'use client';

import Link from 'next/link';
import { ApiClientError } from '@/lib/api';

interface ErrorBannerProps {
  error: ApiClientError | null;
  onRetry?: () => void;
  onRefreshConflict?: () => void;
}

export function ErrorBanner({
  error,
  onRetry,
  onRefreshConflict,
}: ErrorBannerProps) {
  if (!error) return null;

  let actionHint = 'Исправьте указанные данные и повторите действие.';
  if (error.status === 0) {
    actionHint = 'Проверьте соединение с сервером и нажмите «Повторить».';
  } else if (error.status === 401) {
    actionHint = 'Сессия не активна. Войдите в учетную запись.';
  } else if (error.status === 403) {
    actionHint = 'Ваша роль не разрешает выполнение этой операции.';
  } else if (error.status === 404) {
    actionHint = 'Запрашиваемый объект отсутствует или недоступен вашей учетной записи.';
  } else if (error.status === 409) {
    actionHint =
      'Состояние данных изменилось или нарушено предметное ограничение. Обновите карточку — введенный текст формы сохранен.';
  } else if (error.status === 503) {
    actionHint =
      'Вспомогательный сервис отчетов временно недоступен. Основные разделы сайта продолжают работать.';
  }

  return (
    <div className="alert alert-error" role="alert">
      <div className="alert-header">
        <strong>Код ошибки: {error.code}</strong>
        {error.status > 0 && <span className="badge badge-danger">HTTP {error.status}</span>}
      </div>
      <p>{error.message}</p>
      <p className="muted-sm">{actionHint}</p>
      <div className="btn-row">
        {error.status === 409 && onRefreshConflict && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRefreshConflict}
          >
            Обновить актуальные данные
          </button>
        )}
        {(error.status === 0 || error.status === 503 || error.status >= 500) &&
          onRetry && (
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              Повторить запрос
            </button>
          )}
        {error.status === 401 && (
          <Link href="/login" className="btn btn-primary">
            Перейти ко входу
          </Link>
        )}
      </div>
    </div>
  );
}
