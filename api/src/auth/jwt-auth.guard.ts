import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ApiException } from '../common/api-error';
import { AuthUser, ROLES_KEY, UserRole } from '../common/decorators';
import { User, UserDocument } from './user.schema';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = this.extractRequest(context);
    const authHeader = req?.headers?.authorization;
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Требуется вход в систему (отсутствует токен доступа)',
      );
    }

    const token = authHeader.slice(7).trim();
    let payload: { sub: string };
    try {
      payload = await this.jwtService.verifyAsync<{ sub: string }>(token);
    } catch {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        'TOKEN_EXPIRED_OR_INVALID',
        'Сессия истекла или токен недействителен. Выполните вход повторно.',
      );
    }

    const user = await this.userModel
      .findById(payload.sub)
      .select('_id email displayName role active')
      .lean();

    if (!user) {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Учетная запись не найдена',
      );
    }

    if (!user.active) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_DISABLED',
        'Учетная запись деактивирована',
      );
    }

    req.user = {
      id: String(user._id),
      email: user.email,
      displayName: user.displayName,
      role: user.role,
    };
    return true;
  }

  private extractRequest(context: ExecutionContext): {
    headers?: Record<string, string | undefined>;
    user?: AuthUser;
  } {
    if (context.getType<string>() === 'graphql') {
      return GqlExecutionContext.create(context).getContext().req;
    }
    return context.switchToHttp().getRequest();
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const req =
      context.getType<string>() === 'graphql'
        ? GqlExecutionContext.create(context).getContext().req
        : context.switchToHttp().getRequest();

    const user: AuthUser | undefined = req?.user;
    if (!user) {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Требуется вход в систему',
      );
    }

    if (!requiredRoles.includes(user.role)) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Недостаточно прав для выполнения данной операции',
      );
    }
    return true;
  }
}
