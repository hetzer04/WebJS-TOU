'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuthSession } from '@/components/AppShell';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ApiClientError, apiRequest } from '@/lib/api';
import {
  almatyLocalInputToIso,
  defaultFutureAlmatyLocalInput,
  formatAlmatyDateTime,
} from '@/lib/format';
import { onRealtimeEvent, subscribeSocketCourseRoom } from '@/lib/socket';

interface CourseDetail {
  id: string;
  title: string;
  description: string;
  code: string;
  categoryId: string;
  categoryName: string;
  teacherId: string;
  teacherName: string;
  status: 'active' | 'archived';
  startDate: string;
  version: number;
  assignmentsCount: number;
  activeEnrollmentsCount: number;
  cacheHit: boolean;
}

interface EnrollmentRow {
  id: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  status: 'active' | 'dropped';
  submissionCount: number;
  lastSubmittedAt: string | null;
}

interface AssignmentRow {
  id: string;
  title: string;
  description: string;
  dueAt: string;
  maxScore: number;
  status: 'published' | 'closed';
  params: {
    allowLate: boolean;
    maxAttempts: number;
    minLength: number;
    formatHint: string;
  };
}

export function CourseDetailView({ courseId }: { courseId: string }) {
  const auth = useAuthSession();
  const isOwnerOrAdmin =
    auth.user?.role === 'teacher' || auth.user?.role === 'admin';

  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [assignTotal, setAssignTotal] = useState(0);
  const [assignPage, setAssignPage] = useState(1);
  const [assignSearch, setAssignSearch] = useState('');
  const [assignStatus, setAssignStatus] = useState<'' | 'published' | 'closed'>('');
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);

  // Редактирование курса с оптимистичной версией (без потери черновика при 409)
  const [editingCourse, setEditingCourse] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'archived'>('active');
  const [savingCourse, setSavingCourse] = useState(false);
  const [editError, setEditError] = useState<ApiClientError | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);

  // Зачисление студента
  const [studentEmail, setStudentEmail] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [enrollError, setEnrollError] = useState<ApiClientError | null>(null);
  const [enrollSuccess, setEnrollSuccess] = useState<string | null>(null);

  // Создание задания
  const [aTitle, setATitle] = useState('');
  const [aDescription, setADescription] = useState('');
  const [aDueLocal, setADueLocal] = useState(() => defaultFutureAlmatyLocalInput(14));
  const [aMaxScore, setAMaxScore] = useState(100);
  const [aAllowLate, setAAllowLate] = useState(true);
  const [aMaxAttempts, setAMaxAttempts] = useState(5);
  const [aMinLength, setAMinLength] = useState(15);
  const [aFormatHint, setAFormatHint] = useState(
    'Текстовый ответ с пояснением решения',
  );
  const [creatingAssignment, setCreatingAssignment] = useState(false);
  const [assignmentError, setAssignmentError] = useState<ApiClientError | null>(
    null,
  );
  const [assignmentSuccess, setAssignmentSuccess] = useState<string | null>(null);

  const limit = 10;

  const loadAll = useCallback(
    async (preserveEditDraft = false) => {
      if (!auth.user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);

      try {
        const qs = new URLSearchParams({
          page: String(assignPage),
          limit: String(limit),
        });
        if (assignSearch.trim()) qs.set('q', assignSearch.trim());
        if (assignStatus) qs.set('status', assignStatus);

        const [courseRes, assignRes] = await Promise.all([
          apiRequest<CourseDetail>(`/api/v1/courses/${courseId}`),
          apiRequest<{ items: AssignmentRow[]; total: number }>(
            `/api/v1/courses/${courseId}/assignments?${qs.toString()}`,
          ),
        ]);

        setCourse(courseRes);
        setAssignments(assignRes.items);
        setAssignTotal(assignRes.total);

        if (!preserveEditDraft && !editingCourse) {
          setEditTitle(courseRes.title);
          setEditDescription(courseRes.description);
          setEditStatus(courseRes.status);
        }

        if (auth.user.role === 'teacher' || auth.user.role === 'admin') {
          const enrollRes = await apiRequest<{ items: EnrollmentRow[] }>(
            `/api/v1/courses/${courseId}/enrollments`,
          );
          setEnrollments(enrollRes.items);
        }

        subscribeSocketCourseRoom(courseId);
      } catch (err) {
        setLoadError(
          err instanceof ApiClientError
            ? err
            : new ApiClientError(500, 'LOAD_ERROR', 'Ошибка чтения курса'),
        );
      } finally {
        setLoading(false);
      }
    },
    [auth.user, courseId, assignPage, assignSearch, assignStatus, editingCourse],
  );

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    const unsub = onRealtimeEvent((ev) => {
      if (
        ev.type === 'reconnected' ||
        (ev.courseId && ev.courseId === courseId)
      ) {
        loadAll(true);
      }
    });
    return unsub;
  }, [courseId, loadAll]);

  if (!auth.user) {
    return (
      <section className="card">
        <h1 className="page-title">Страница курса</h1>
        <p className="muted">Войдите в систему для доступа к учебному курсу.</p>
        <Link href="/login" className="btn btn-primary">
          Войти
        </Link>
      </section>
    );
  }

  if (loadError?.status === 404) {
    return (
      <section className="card">
        <h1 className="page-title">404 — Курс не найден или нет доступа</h1>
        <p className="muted">
          Курс с указанным идентификатором не существует, либо вы не зачислены на этот
          закрытый курс.
        </p>
        <Link href="/courses" className="btn btn-primary">
          Вернуться к моим курсам
        </Link>
      </section>
    );
  }

  const handleSaveCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (!course || savingCourse) return;
    setSavingCourse(true);
    setEditError(null);
    setEditSuccess(null);

    try {
      const updated = await apiRequest<CourseDetail>(
        `/api/v1/courses/${courseId}`,
        {
          method: 'PATCH',
          body: {
            title: editTitle,
            description: editDescription,
            status: editStatus,
            version: course.version,
          },
        },
      );
      setCourse((prev) => (prev ? { ...prev, ...updated, cacheHit: false } : prev));
      setEditSuccess(
        `Изменения сохранены (новая версия v${updated.version}, кеш курса очищен).`,
      );
      setEditingCourse(false);
    } catch (err) {
      setEditError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'SAVE_ERROR', 'Не удалось обновить курс'),
      );
    } finally {
      setSavingCourse(false);
    }
  };

  const handleRefreshOnConflict = async () => {
    setEditError(null);
    await loadAll(true); // Сохраняем введенный текст editTitle/editDescription, обновляя только course.version!
    setEditSuccess(
      'Актуальная версия карточки загружена с сервера. Введенный вами текст сохранен — можно отправить повторно.',
    );
  };

  const handleEnroll = async (e: FormEvent) => {
    e.preventDefault();
    if (enrolling) return;
    setEnrolling(true);
    setEnrollError(null);
    setEnrollSuccess(null);

    try {
      const res = await apiRequest<EnrollmentRow>(
        `/api/v1/courses/${courseId}/enrollments`,
        {
          method: 'POST',
          body: { studentEmail },
        },
      );
      setStudentEmail('');
      setEnrollSuccess(`Студент ${res.studentName} (${res.studentEmail}) зачислен.`);
      await loadAll(true);
    } catch (err) {
      setEnrollError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'ENROLL_ERROR', 'Ошибка зачисления'),
      );
    } finally {
      setEnrolling(false);
    }
  };

  const handleDropEnrollment = async (row: EnrollmentRow) => {
    const reason = window.prompt(
      `Подтвердите отмену зачисления студента ${row.studentName}. Укажите причину (минимум 3 символа):`,
      'Перевод в другую подгруппу',
    );
    if (reason === null) return;
    setEnrollError(null);
    setEnrollSuccess(null);

    try {
      await apiRequest(
        `/api/v1/courses/${courseId}/enrollments/${row.id}`,
        {
          method: 'DELETE',
          body: { reason },
        },
      );
      setEnrollSuccess(`Зачисление студента ${row.studentName} отменено.`);
      await loadAll(true);
    } catch (err) {
      setEnrollError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'DROP_ERROR', 'Ошибка отмены зачисления'),
      );
    }
  };

  const handleCreateAssignment = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingAssignment) return;
    setCreatingAssignment(true);
    setAssignmentError(null);
    setAssignmentSuccess(null);

    try {
      const created = await apiRequest<AssignmentRow>(
        `/api/v1/courses/${courseId}/assignments`,
        {
          method: 'POST',
          body: {
            title: aTitle,
            description: aDescription,
            dueAt: almatyLocalInputToIso(aDueLocal),
            maxScore: Number(aMaxScore),
            params: {
              allowLate: aAllowLate,
              maxAttempts: Number(aMaxAttempts),
              minLength: Number(aMinLength),
              formatHint: aFormatHint,
            },
          },
        },
      );
      setATitle('');
      setADescription('');
      setAssignmentSuccess(`Задание «${created.title}» опубликовано.`);
      await loadAll(true);
    } catch (err) {
      setAssignmentError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'ASSIGN_ERROR', 'Ошибка создания задания'),
      );
    } finally {
      setCreatingAssignment(false);
    }
  };

  return (
    <div>
      <ErrorBanner error={loadError} onRetry={() => loadAll(true)} />

      {loading && !course ? (
        <section className="card">
          <p className="muted">Загрузка карточки курса...</p>
        </section>
      ) : (
        course && (
          <>
            <section className="card">
              <div className="card-header">
                <div>
                  <span className="badge badge-neutral">{course.code}</span>{' '}
                  <span
                    className={
                      course.status === 'active'
                        ? 'badge badge-success'
                        : 'badge badge-warn'
                    }
                  >
                    {course.status === 'active' ? 'Активный курс' : 'Архивный курс'}
                  </span>{' '}
                  <span className="badge badge-neutral">
                    Версия документа: v{course.version} (
                    {course.cacheHit ? 'теплый кеш 60с' : 'свежее чтение БД'})
                  </span>
                  <h1 className="page-title" style={{ marginTop: '0.4rem' }}>
                    {course.title}
                  </h1>
                </div>

                <div className="btn-row" style={{ marginTop: 0 }}>
                  <Link href="/courses" className="btn btn-outline btn-sm">
                    ← Все курсы
                  </Link>
                  <Link
                    href={`/courses/${course.id}/report`}
                    className="btn btn-secondary btn-sm"
                  >
                    Отчет курса и CSV
                  </Link>
                  {isOwnerOrAdmin && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        if (!editingCourse) {
                          setEditTitle(course.title);
                          setEditDescription(course.description);
                          setEditStatus(course.status);
                        }
                        setEditingCourse((v) => !v);
                      }}
                    >
                      {editingCourse ? 'Скрыть форму' : 'Редактировать курс'}
                    </button>
                  )}
                </div>
              </div>

              <p className="muted">
                {course.description || 'Описание курса не заполнено.'}
              </p>
              <p className="muted-sm">
                <strong>Категория:</strong> {course.categoryName} •{' '}
                <strong>Преподаватель:</strong> {course.teacherName} •{' '}
                <strong>Дата начала:</strong> {course.startDate} •{' '}
                <strong>Активных студентов:</strong> {course.activeEnrollmentsCount} чел.
              </p>

              {editSuccess && (
                <div className="alert alert-success">{editSuccess}</div>
              )}
              <ErrorBanner
                error={editError}
                onRefreshConflict={handleRefreshOnConflict}
              />

              {editingCourse && isOwnerOrAdmin && (
                <form
                  onSubmit={handleSaveCourse}
                  style={{
                    marginTop: '1rem',
                    paddingTop: '1rem',
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <h2 className="section-title">
                    Редактирование курса (оптимистичная блокировка v{course.version})
                  </h2>
                  <div className="grid-2">
                    <div className="form-group">
                      <label htmlFor="edit-course-title" className="form-label">
                        Название курса (3–120 символов)
                      </label>
                      <input
                        id="edit-course-title"
                        type="text"
                        className="input"
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="edit-course-status" className="form-label">
                        Статус курса
                      </label>
                      <select
                        id="edit-course-status"
                        className="select"
                        value={editStatus}
                        onChange={(e) =>
                          setEditStatus(e.target.value as 'active' | 'archived')
                        }
                      >
                        <option value="active">Активен</option>
                        <option value="archived">В архиве</option>
                      </select>
                    </div>
                  </div>
                  <div className="form-group">
                    <label htmlFor="edit-course-desc" className="form-label">
                      Описание курса (до 4000 символов)
                    </label>
                    <textarea
                      id="edit-course-desc"
                      className="textarea"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={savingCourse}
                  >
                    {savingCourse ? 'Сохранение...' : 'Сохранить изменения'}
                  </button>
                </form>
              )}
            </section>

            <section className="card">
              <div className="card-header">
                <h2 className="section-title">Учебные задания курса</h2>
              </div>

              <div className="filter-bar">
                <div className="filter-item">
                  <label htmlFor="assign-search" className="form-label">
                    Поиск по названию задания
                  </label>
                  <input
                    id="assign-search"
                    type="search"
                    className="input"
                    placeholder="Например: Лабораторная"
                    value={assignSearch}
                    onChange={(e) => {
                      setAssignSearch(e.target.value);
                      setAssignPage(1);
                    }}
                  />
                </div>
                <div className="filter-item">
                  <label htmlFor="assign-status" className="form-label">
                    Фильтр статуса приема
                  </label>
                  <select
                    id="assign-status"
                    className="select"
                    value={assignStatus}
                    onChange={(e) => {
                      setAssignStatus(
                        e.target.value as '' | 'published' | 'closed',
                      );
                      setAssignPage(1);
                    }}
                  >
                    <option value="">Все задания</option>
                    <option value="published">Открыт прием</option>
                    <option value="closed">Прием закрыт</option>
                  </select>
                </div>
              </div>

              {assignments.length === 0 ? (
                <p className="muted">Заданий по выбранному фильтру пока нет.</p>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Задание</th>
                          <th>Срок сдачи</th>
                          <th>Макс. балл</th>
                          <th>Параметры сдачи</th>
                          <th>Статус</th>
                          <th>Переход</th>
                        </tr>
                      </thead>
                      <tbody>
                        {assignments.map((a) => (
                          <tr key={a.id}>
                            <td>
                              <Link href={`/assignments/${a.id}`}>
                                <strong>{a.title}</strong>
                              </Link>
                              <div className="muted-sm">{a.description}</div>
                            </td>
                            <td>{formatAlmatyDateTime(a.dueAt)}</td>
                            <td>{a.maxScore} балл.</td>
                            <td className="muted-sm">
                              До {a.params.maxAttempts} попыток, мин.{' '}
                              {a.params.minLength} симв.,{' '}
                              {a.params.allowLate
                                ? 'просрочка разрешена'
                                : 'строгий дедлайн'}
                            </td>
                            <td>
                              <span
                                className={
                                  a.status === 'published'
                                    ? 'badge badge-success'
                                    : 'badge badge-neutral'
                                }
                              >
                                {a.status === 'published' ? 'Открыто' : 'Закрыто'}
                              </span>
                            </td>
                            <td>
                              <Link
                                href={`/assignments/${a.id}`}
                                className="btn btn-primary btn-sm"
                              >
                                {isOwnerOrAdmin ? 'Оценивание' : 'Сдать работу'}
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {assignTotal > limit && (
                    <div className="pagination-bar">
                      <span className="muted-sm">
                        Стр. {assignPage} • Всего заданий: {assignTotal}
                      </span>
                      <div className="btn-row" style={{ marginTop: 0 }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={assignPage <= 1}
                          onClick={() => setAssignPage((p) => p - 1)}
                        >
                          Назад
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={assignPage * limit >= assignTotal}
                          onClick={() => setAssignPage((p) => p + 1)}
                        >
                          Вперед
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {isOwnerOrAdmin && (
              <div className="grid-2">
                <section className="card">
                  <h2 className="section-title">Опубликовать новое задание</h2>
                  {assignmentSuccess && (
                    <div className="alert alert-success">{assignmentSuccess}</div>
                  )}
                  <ErrorBanner error={assignmentError} />

                  <form onSubmit={handleCreateAssignment} noValidate>
                    <div className="form-group">
                      <label htmlFor="assign-title" className="form-label">
                        Название задания (обязательно, 3–120 символов)
                      </label>
                      <input
                        id="assign-title"
                        type="text"
                        className="input"
                        required
                        value={aTitle}
                        onChange={(e) => setATitle(e.target.value)}
                      />
                      {assignmentError?.fields?.title && (
                        <span className="field-error">
                          {assignmentError.fields.title}
                        </span>
                      )}
                    </div>

                    <div className="form-group">
                      <label htmlFor="assign-desc" className="form-label">
                        Текст задания (обязательно, 5–4000 символов)
                      </label>
                      <textarea
                        id="assign-desc"
                        className="textarea"
                        required
                        value={aDescription}
                        onChange={(e) => setADescription(e.target.value)}
                      />
                      {assignmentError?.fields?.description && (
                        <span className="field-error">
                          {assignmentError.fields.description}
                        </span>
                      )}
                    </div>

                    <div className="grid-2">
                      <div className="form-group">
                        <label htmlFor="assign-due" className="form-label">
                          Срок сдачи (Asia/Almaty UTC+5)
                        </label>
                        <input
                          id="assign-due"
                          type="datetime-local"
                          className="input"
                          required
                          value={aDueLocal}
                          onChange={(e) => setADueLocal(e.target.value)}
                        />
                      </div>

                      <div className="form-group">
                        <label htmlFor="assign-max" className="form-label">
                          Максимальный балл (1–1000 балл.)
                        </label>
                        <input
                          id="assign-max"
                          type="number"
                          className="input"
                          min={1}
                          max={1000}
                          required
                          value={aMaxScore}
                          onChange={(e) => setAMaxScore(Number(e.target.value))}
                        />
                      </div>
                    </div>

                    <div className="grid-2">
                      <div className="form-group">
                        <label htmlFor="assign-attempts" className="form-label">
                          Лимит версий студента (1–20 попыток)
                        </label>
                        <input
                          id="assign-attempts"
                          type="number"
                          className="input"
                          min={1}
                          max={20}
                          required
                          value={aMaxAttempts}
                          onChange={(e) => setAMaxAttempts(Number(e.target.value))}
                        />
                      </div>

                      <div className="form-group">
                        <label htmlFor="assign-minlen" className="form-label">
                          Мин. длина ответа (1–2000 симв.)
                        </label>
                        <input
                          id="assign-minlen"
                          type="number"
                          className="input"
                          min={1}
                          max={2000}
                          required
                          value={aMinLength}
                          onChange={(e) => setAMinLength(Number(e.target.value))}
                        />
                      </div>
                    </div>

                    <div className="form-group">
                      <label htmlFor="assign-hint" className="form-label">
                        Подсказка формата ответа (до 240 символов)
                      </label>
                      <input
                        id="assign-hint"
                        type="text"
                        className="input"
                        value={aFormatHint}
                        onChange={(e) => setAFormatHint(e.target.value)}
                      />
                    </div>

                    <div className="checkbox-row">
                      <input
                        id="assign-late"
                        type="checkbox"
                        checked={aAllowLate}
                        onChange={(e) => setAAllowLate(e.target.checked)}
                      />
                      <label htmlFor="assign-late" className="form-label">
                        Разрешить сдачу после дедлайна (с пометкой «Просрочена»)
                      </label>
                    </div>

                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={creatingAssignment}
                    >
                      {creatingAssignment ? 'Публикация...' : 'Создать задание'}
                    </button>
                  </form>
                </section>

                <section className="card">
                  <h2 className="section-title">Зачисления студентов на курс</h2>
                  {enrollSuccess && (
                    <div className="alert alert-success">{enrollSuccess}</div>
                  )}
                  <ErrorBanner error={enrollError} />

                  <form onSubmit={handleEnroll} noValidate>
                    <div className="form-group">
                      <label htmlFor="enroll-email" className="form-label">
                        Email студента для зачисления (обязательно)
                      </label>
                      <input
                        id="enroll-email"
                        type="email"
                        className="input"
                        required
                        placeholder="student@studytrack.kz"
                        value={studentEmail}
                        onChange={(e) => setStudentEmail(e.target.value)}
                      />
                      {enrollError?.fields?.studentEmail && (
                        <span className="field-error">
                          {enrollError.fields.studentEmail}
                        </span>
                      )}
                    </div>
                    <button
                      type="submit"
                      className="btn btn-secondary"
                      disabled={enrolling}
                    >
                      {enrolling ? 'Зачисление...' : 'Зачислить студента'}
                    </button>
                  </form>

                  <div className="table-wrap" style={{ marginTop: '1rem' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Студент</th>
                          <th>Статус</th>
                          <th>Сдано версий</th>
                          <th>Действие</th>
                        </tr>
                      </thead>
                      <tbody>
                        {enrollments.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="muted">
                              На курс пока не зачислен ни один студент.
                            </td>
                          </tr>
                        ) : (
                          enrollments.map((en) => (
                            <tr key={en.id}>
                              <td>
                                <strong>{en.studentName}</strong>
                                <div className="muted-sm">{en.studentEmail}</div>
                              </td>
                              <td>
                                <span
                                  className={
                                    en.status === 'active'
                                      ? 'badge badge-success'
                                      : 'badge badge-danger'
                                  }
                                >
                                  {en.status === 'active' ? 'Зачислен' : 'Отчислен'}
                                </span>
                              </td>
                              <td>{en.submissionCount} шт.</td>
                              <td>
                                {en.status === 'active' ? (
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    onClick={() => handleDropEnrollment(en)}
                                  >
                                    Отчислить
                                  </button>
                                ) : (
                                  <span className="muted-sm">—</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
