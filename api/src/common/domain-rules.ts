import { HttpStatus } from '@nestjs/common';
import { ApiException } from './api-error';

export interface VersionSnapshot {
  versionNumber: number;
  status: 'submitted' | 'graded';
  currentScore: number | null;
  isLate: boolean;
  submittedAt: Date;
}

/**
 * Section 1 & 6:
 * Для расчета текущего результата используется последняя оцененная версия,
 * а прежние оценки сохраняются.
 */
export function computeLatestGradedResult(versions: VersionSnapshot[]): {
  effectiveScore: number | null;
  gradedVersionNumber: number | null;
  latestVersionNumber: number | null;
  hasLateSubmission: boolean;
} {
  if (versions.length === 0) {
    return {
      effectiveScore: null,
      gradedVersionNumber: null,
      latestVersionNumber: null,
      hasLateSubmission: false,
    };
  }

  const sorted = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
  const latest = sorted[0];
  const latestGraded = sorted.find(
    (v) => v.status === 'graded' && typeof v.currentScore === 'number',
  );

  return {
    effectiveScore: latestGraded ? latestGraded.currentScore : null,
    gradedVersionNumber: latestGraded ? latestGraded.versionNumber : null,
    latestVersionNumber: latest.versionNumber,
    hasLateSubmission: sorted.some((v) => v.isLate),
  };
}

export function evaluateSubmissionWindow(
  now: Date,
  dueAt: Date,
  allowLate: boolean,
): { isLate: boolean } {
  const isLate = now.getTime() > dueAt.getTime();
  if (isLate && !allowLate) {
    throw new ApiException(
      HttpStatus.CONFLICT,
      'ASSIGNMENT_DEADLINE_PASSED',
      'Срок сдачи задания истек, отправка после дедлайна запрещена параметрами задания',
    );
  }
  return { isLate };
}

export function validateScoreRange(score: number, maxScore: number): void {
  if (!Number.isInteger(score) || score < 0 || score > maxScore) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'INVALID_SCORE_RANGE',
      `Оценка должна быть целым числом от 0 до ${maxScore}`,
      { score: `Допустимый диапазон: 0..${maxScore}` },
    );
  }
}

export function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string' || password.length < 10) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      'Пароль должен содержать не менее 10 символов',
      { password: 'Минимум 10 символов' },
    );
  }
  const byteLength = Buffer.byteLength(password, 'utf8');
  if (byteLength > 72) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      'Пароль превышает предел bcrypt в 72 байта UTF-8',
      { password: `Длина ${byteLength} байт превышает максимум 72 байта` },
    );
  }
}

/**
 * Section 9.5:
 * Экранировать CSV и нейтрализовать значения, которые табличная программа может прочитать как формулу.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function formatCsvRow(
  cells: Array<string | number | boolean | null | undefined>,
): string {
  return `${cells.map(escapeCsvCell).join(',')}\r\n`;
}

/**
 * Section 7.4:
 * Принимать ISO 8601 с часовым поясом либо явно обозначенную календарную дату (YYYY-MM-DD).
 * Ограничить отчет периодом до 90 дней.
 */
export function parseReportPeriod(
  fromRaw?: string,
  toRaw?: string,
): { from: Date; to: Date } {
  const now = new Date();
  const defaultTo = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const defaultFrom = new Date(defaultTo.getTime() - 89 * 24 * 60 * 60 * 1000);

  if (!fromRaw && !toRaw) {
    return { from: defaultFrom, to: defaultTo };
  }

  const from = fromRaw ? parseDateInput(fromRaw, 'from', false) : defaultFrom;
  const to = toRaw ? parseDateInput(toRaw, 'to', true) : defaultTo;

  if (from.getTime() > to.getTime()) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'INVALID_DATE_RANGE',
      'Начальная дата периода не может быть позже конечной',
      { from: 'Дата начала должна быть не позже даты окончания' },
    );
  }

  const maxSpanMs = 90 * 24 * 60 * 60 * 1000;
  if (to.getTime() - from.getTime() > maxSpanMs) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'REPORT_PERIOD_TOO_LONG',
      'Период отчета не может превышать 90 дней',
      { to: 'Максимальный период отчета — 90 дней' },
    );
  }

  return { from, to };
}

function parseDateInput(raw: string, field: string, endOfDay: boolean): Date {
  const calendarRegex = /^\d{4}-\d{2}-\d{2}$/;
  const isoWithTzRegex =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

  if (calendarRegex.test(raw)) {
    const iso = endOfDay ? `${raw}T23:59:59.999Z` : `${raw}T00:00:00.000Z`;
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  } else if (isoWithTzRegex.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  throw new ApiException(
    HttpStatus.BAD_REQUEST,
    'INVALID_DATE_FORMAT',
    `Поле ${field} должно быть календарной датой YYYY-MM-DD либо ISO 8601 с часовым поясом`,
    { [field]: 'Ожидается формат YYYY-MM-DD или ISO 8601 с часовым поясом' },
  );
}
