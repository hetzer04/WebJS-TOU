import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { GqlContextType } from '@nestjs/graphql';
import { Response } from 'express';
import { GraphQLError } from 'graphql';

export interface ErrorPayload {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

export class ApiException extends HttpException {
  public readonly code: string;
  public readonly fields?: Record<string, string>;

  constructor(
    status: HttpStatus,
    code: string,
    message: string,
    fields?: Record<string, string>,
  ) {
    super({ message, error: { code, message, ...(fields ? { fields } : {}) } }, status);
    this.message = message;
    this.code = code;
    this.fields = fields;
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const contextType = host.getType<GqlContextType>();

    const normalized = this.normalizeException(exception);

    if (contextType === 'graphql') {
      throw new GraphQLError(normalized.payload.message, {
        extensions: {
          code: normalized.payload.code,
          httpStatus: normalized.status,
          fields: normalized.payload.fields,
        },
      });
    }

    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    // Section 9.5: if headers were already sent during streaming, do not send a second JSON response
    if (res.headersSent) {
      res.end();
      return;
    }

    res.status(normalized.status).json({ error: normalized.payload });
  }

  private normalizeException(exception: unknown): {
    status: number;
    payload: ErrorPayload;
  } {
    if (exception instanceof ApiException) {
      return {
        status: exception.getStatus(),
        payload: {
          code: exception.code,
          message: exception.message,
          ...(exception.fields ? { fields: exception.fields } : {}),
        },
      };
    }

    // MongoDB duplicate key error -> controlled 409
    if (
      exception &&
      typeof exception === 'object' &&
      'code' in exception &&
      (exception as { code?: number }).code === 11000
    ) {
      const keyPattern = (exception as { keyPattern?: Record<string, unknown> })
        .keyPattern;
      const fieldName = keyPattern ? Object.keys(keyPattern)[0] : undefined;
      return {
        status: HttpStatus.CONFLICT,
        payload: {
          code: 'DUPLICATE_ENTRY',
          message: 'Запись с такими уникальными данными уже существует',
          ...(fieldName
            ? { fields: { [fieldName]: 'Значение уже занято' } }
            : {}),
        },
      };
    }

    // Mongoose CastError -> 400
    if (
      exception &&
      typeof exception === 'object' &&
      'name' in exception &&
      (exception as { name?: string }).name === 'CastError'
    ) {
      return {
        status: HttpStatus.BAD_REQUEST,
        payload: {
          code: 'INVALID_OBJECT_ID',
          message: 'Некорректный формат идентификатора',
        },
      };
    }

    if (exception instanceof BadRequestException) {
      const resp = exception.getResponse() as
        | string
        | { message?: string | string[]; error?: ErrorPayload };
      if (typeof resp === 'object' && resp.error?.code) {
        return { status: HttpStatus.BAD_REQUEST, payload: resp.error };
      }
      const messages =
        typeof resp === 'object' && Array.isArray(resp.message)
          ? resp.message
          : [typeof resp === 'string' ? resp : (resp?.message ?? 'Некорректные данные')];

      const fields: Record<string, string> = {};
      for (const msg of messages) {
        const str = String(msg);
        const propMatch = str.match(/^property (\w+) should not exist$/i);
        if (propMatch) {
          fields[propMatch[1]] = 'Неизвестное поле не допускается';
        } else {
          const firstWord = str.split(' ')[0] || 'form';
          if (!fields[firstWord]) {
            fields[firstWord] = str;
          }
        }
      }

      return {
        status: HttpStatus.BAD_REQUEST,
        payload: {
          code: 'VALIDATION_ERROR',
          message: 'Проверьте правильность заполнения полей',
          fields,
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const codeMap: Record<number, string> = {
        400: 'BAD_REQUEST',
        401: 'UNAUTHORIZED',
        403: 'FORBIDDEN',
        404: 'NOT_FOUND',
        409: 'CONFLICT',
        503: 'SERVICE_UNAVAILABLE',
      };
      return {
        status,
        payload: {
          code: codeMap[status] ?? 'HTTP_ERROR',
          message: exception.message || 'Ошибка обработки запроса',
        },
      };
    }

    console.error('[api] Unexpected internal error:', exception);
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      payload: {
        code: 'INTERNAL_ERROR',
        message: 'Внутренняя ошибка сервера. Повторите попытку позже.',
      },
    };
  }
}
