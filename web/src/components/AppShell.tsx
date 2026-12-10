'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  apiRequest,
  clearAuthSession,
  getAuthSnapshot,
  getServerAuthSnapshot,
  subscribeAuth,
} from '@/lib/api';
import { roleLabel } from '@/lib/format';
import {
  getSocketStateSnapshot,
  onRealtimeEvent,
  subscribeSocketState,
} from '@/lib/socket';

export function useAuthSession() {
  return useSyncExternalStore(
    subscribeAuth,
    getAuthSnapshot,
    getServerAuthSnapshot,
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const auth = useAuthSession();
  const socketState = useSyncExternalStore(
    subscribeSocketState,
    getSocketStateSnapshot,
    () => 'disconnected',
  );
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onRealtimeEvent((ev) => {
      if (ev.type === 'submission.created') {
        setLiveNotice(
          `Получено событие Socket: отправлена версия №${ev.versionNumber}${ev.isLate ? ' (просрочена)' : ''}`,
        );
      } else if (ev.type === 'grade.changed') {
        setLiveNotice(
          `Получено событие Socket: выставлена оценка ${ev.score} балл. за версию №${ev.versionNumber}`,
        );
      } else if (ev.type === 'membership.revoked') {
        setLiveNotice('Доступ к курсу был отозван преподавателем.');
      } else if (ev.type === 'reconnected') {
        setLiveNotice('Соединение Socket восстановлено — данные синхронизированы.');
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!liveNotice) return;
    const timer = setTimeout(() => setLiveNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [liveNotice]);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/v1/auth/logout', {
        method: 'POST',
        skipAuthClearOn401: true,
      });
    } catch {
      // Даже при сетевом сбое очищаем локальный JWT в памяти и закрываем Socket
    } finally {
      clearAuthSession();
      router.push('/login');
    }
  };

  return (
    <div className="app-wrapper">
      <header className="topbar">
        <div className="container topbar-inner">
          <div className="brand-block">
            <Link href={auth.user ? '/courses' : '/login'} className="brand-title">
              StudyTrack
            </Link>
            <span className="brand-sub">Учет учебных заданий и результатов</span>
          </div>

          <nav className="nav-links" aria-label="Основная навигация">
            {auth.user ? (
              <>
                <Link
                  href="/courses"
                  className={pathname.startsWith('/courses') ? 'nav-link active' : 'nav-link'}
                >
                  Мои курсы
                </Link>
                {auth.user.role === 'student' && (
                  <Link
                    href="/results"
                    className={pathname === '/results' ? 'nav-link active' : 'nav-link'}
                  >
                    Личные результаты
                  </Link>
                )}
                <Link
                  href="/profile"
                  className={pathname === '/profile' ? 'nav-link active' : 'nav-link'}
                >
                  Личный раздел
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className={pathname === '/login' ? 'nav-link active' : 'nav-link'}
                >
                  Вход
                </Link>
                <Link
                  href="/register"
                  className={pathname === '/register' ? 'nav-link active' : 'nav-link'}
                >
                  Регистрация
                </Link>
              </>
            )}
          </nav>

          {auth.user && (
            <div className="user-bar">
              <span
                className={
                  socketState === 'connected'
                    ? 'socket-pill socket-online'
                    : 'socket-pill socket-offline'
                }
                title="Статус соединения реального времени Socket.IO"
              >
                {socketState === 'connected'
                  ? 'Socket: онлайн'
                  : 'Socket: отключен'}
              </span>
              <span className="user-chip">
                {auth.user.displayName} ({roleLabel(auth.user.role)})
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleLogout}
              >
                Выйти
              </button>
            </div>
          )}
        </div>
      </header>

      {liveNotice && (
        <div className="container" style={{ paddingTop: '0.75rem' }}>
          <div className="alert alert-info" role="status">
            <span>{liveNotice}</span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setLiveNotice(null)}
            >
              Скрыть
            </button>
          </div>
        </div>
      )}

      <main className="container main-content">{children}</main>

      <footer className="footer">
        <div className="container footer-inner">
          <span>StudyTrack • ТЗ №06 (Next.js + NestJS/Express + MongoDB Replica Set)</span>
          <span>Часовой пояс отображения: Asia/Almaty (UTC+5)</span>
        </div>
      </footer>
    </div>
  );
}
