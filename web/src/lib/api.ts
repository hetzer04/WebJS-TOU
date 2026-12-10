import { connectRealtimeSocket, disconnectRealtimeSocket } from './socket';

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: 'student' | 'teacher' | 'admin';
}

export interface AuthState {
  accessToken: string | null;
  user: SessionUser | null;
  expiresAt: number | null;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly fields?: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

// Раздел 4.3 ТЗ: хранение JWT со сроком 60 минут строго в памяти клиента (без localStorage)
let authState: AuthState = {
  accessToken: null,
  user: null,
  expiresAt: null,
};
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
const authListeners = new Set<() => void>();

function notifyAuthListeners() {
  for (const listener of authListeners) {
    listener();
  }
}

export function setAuthSession(
  accessToken: string,
  user: SessionUser,
  expiresInSeconds = 3600,
): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
  }
  const expiresAt = Date.now() + expiresInSeconds * 1000;
  authState = { accessToken, user, expiresAt };
  connectRealtimeSocket(accessToken);

  // При истечении срока авторизации автоматически остановить закрытые подписки и очистить состояние
  expiryTimer = setTimeout(() => {
    clearAuthSession();
  }, expiresInSeconds * 1000);

  notifyAuthListeners();
}

export function clearAuthSession(): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  disconnectRealtimeSocket();
  authState = { accessToken: null, user: null, expiresAt: null };
  notifyAuthListeners();
}

export function subscribeAuth(listener: () => void): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function getAuthSnapshot(): AuthState {
  return authState;
}

const SERVER_SNAPSHOT: AuthState = {
  accessToken: null,
  user: null,
  expiresAt: null,
};

export function getServerAuthSnapshot(): AuthState {
  return SERVER_SNAPSHOT;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    skipAuthClearOn401?: boolean;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (authState.accessToken) {
    headers.Authorization = `Bearer ${authState.accessToken}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Не удалось связаться с сервером API. Проверьте сетевое подключение и попробуйте снова.',
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 401 && !options.skipAuthClearOn401) {
      clearAuthSession();
    }
    const errObj = data?.error;
    throw new ApiClientError(
      res.status,
      errObj?.code ?? `HTTP_${res.status}`,
      errObj?.message ?? 'Ошибка выполнения запроса к серверу',
      errObj?.fields,
    );
  }

  return data as T;
}

export async function graphqlRequest<T>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (authState.accessToken) {
    headers.Authorization = `Bearer ${authState.accessToken}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/graphql`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      cache: 'no-store',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Сетевая ошибка при обращении к /graphql',
    );
  }

  const payload = await res.json().catch(() => null);
  if (payload?.errors?.length) {
    const first = payload.errors[0];
    const httpStatus = Number(first.extensions?.httpStatus ?? 400);
    if (httpStatus === 401) {
      clearAuthSession();
    }
    throw new ApiClientError(
      httpStatus,
      first.extensions?.code ?? 'GRAPHQL_ERROR',
      first.message ?? 'Ошибка GraphQL-запроса',
      first.extensions?.fields,
    );
  }

  if (!res.ok || !payload?.data) {
    throw new ApiClientError(
      res.status,
      'GRAPHQL_ERROR',
      'Некорректный ответ GraphQL-сервера',
    );
  }

  return payload.data as T;
}

export async function downloadCourseCsv(params: {
  courseId: string;
  from?: string;
  to?: string;
}): Promise<void> {
  const qs = new URLSearchParams({ courseId: params.courseId });
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/reports/export.csv?${qs.toString()}`, {
      method: 'GET',
      headers: authState.accessToken
        ? { Authorization: `Bearer ${authState.accessToken}` }
        : {},
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Сетевая ошибка при скачивании CSV-отчета',
    );
  }

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401) clearAuthSession();
    throw new ApiClientError(
      res.status,
      data?.error?.code ?? `HTTP_${res.status}`,
      data?.error?.message ?? 'Не удалось сформировать CSV-отчет',
      data?.error?.fields,
    );
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `studytrack-report-${params.courseId.slice(-6)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
