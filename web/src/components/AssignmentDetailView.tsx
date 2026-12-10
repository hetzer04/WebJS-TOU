'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuthSession } from '@/components/AppShell';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ApiClientError, apiRequest } from '@/lib/api';
import { formatAlmatyDateTime } from '@/lib/format';
import { onRealtimeEvent, subscribeSocketCourseRoom } from '@/lib/socket';

interface AssignmentDetail {
  id: string;
  courseId: string;
  courseTitle: string;
  courseCode: string;
  teacherId: string;
  teacherName: string;
  title: string;
  description: string;
  dueAt: string;
  maxScore: number;
  status: 'published' | 'closed';
  version: number;
  params: {
    allowLate: boolean;
    maxAttempts: number;
    minLength: number;
    formatHint: string;
  };
}

interface SubmissionItem {
  id: string;
  assignmentId: string;
  courseId: string;
  authorId: string;
  authorName: string;
  authorEmail: string;
  versionNumber: number;
  content: string;
  submittedAt: string;
  isLate: boolean;
  status: 'submitted' | 'graded';
  currentScore: number | null;
  maxScore: number;
  feedback: string;
  gradedAt: string | null;
  version: number;
}

interface StudentSummary {
  effectiveScore: number | null;
  gradedVersionNumber: number | null;
  latestVersionNumber: number | null;
  hasLateSubmission: boolean;
  maxScore: number;
}

interface GradeHistoryRow {
  id: string;
  versionNumber: number;
  score: number;
  maxScore: number;
  feedback: string;
  teacherName: string;
  gradedAt: string;
}

export function AssignmentDetailView({
  assignmentId,
}: {
  assignmentId: string;
}) {
  const auth = useAuthSession();
  const isTeacherOrAdmin =
    auth.user?.role === 'teacher' || auth.user?.role === 'admin';

  const [assignment, setAssignment] = useState<AssignmentDetail | null>(null);
  const [submissions, setSubmissions] = useState<SubmissionItem[]>([]);
  const [totalSubs, setTotalSubs] = useState(0);
  const [summary, setSummary] = useState<StudentSummary | null>(null);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'submitted' | 'graded'>('');
  const [lateFilter, setLateFilter] = useState<'' | 'true' | 'false'>('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);

  // Форма сдачи новой версии студентом
  const [content, setContent] = useState('');
  const [submittingWork, setSubmittingWork] = useState(false);
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Кабинет оценивания конкретной версии преподавателем
  const [selectedSub, setSelectedSub] = useState<SubmissionItem | null>(null);
  const [gradeScore, setGradeScore] = useState<number>(0);
  const [gradeFeedback, setGradeFeedback] = useState('');
  const [gradeReason, setGradeReason] = useState('');
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState<ApiClientError | null>(null);
  const [gradeSuccess, setGradeSuccess] = useState<string | null>(null);

  // Просмотр истории оценок версии
  const [historySubId, setHistorySubId] = useState<string | null>(null);
  const [gradeHistory, setGradeHistory] = useState<GradeHistoryRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const limit = 10;

  const loadSnapshot = useCallback(async () => {
    if (!auth.user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);

    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (q.trim()) qs.set('q', q.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (lateFilter) qs.set('isLate', lateFilter);

      const [assignRes, subsRes] = await Promise.all([
        apiRequest<AssignmentDetail>(`/api/v1/assignments/${assignmentId}`),
        apiRequest<{
          items: SubmissionItem[];
          total: number;
          summary: StudentSummary | null;
        }>(`/api/v1/assignments/${assignmentId}/submissions?${qs.toString()}`),
      ]);

      setAssignment(assignRes);
      setSubmissions(subsRes.items);
      setTotalSubs(subsRes.total);
      setSummary(subsRes.summary);
      subscribeSocketCourseRoom(assignRes.courseId);
    } catch (err) {
      setLoadError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'LOAD_ERROR', 'Ошибка загрузки задания'),
      );
    } finally {
      setLoading(false);
    }
  }, [auth.user, assignmentId, page, q, statusFilter, lateFilter]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  // Живое обновление при событиях Socket.IO или восстановлении связи (reconnect)
  useEffect(() => {
    const unsub = onRealtimeEvent((ev) => {
      if (
        ev.type === 'reconnected' ||
        ev.assignmentId === assignmentId
      ) {
        loadSnapshot();
      }
    });
    return unsub;
  }, [assignmentId, loadSnapshot]);

  if (!auth.user) {
    return (
      <section className="card">
        <h1 className="page-title">Учебное задание</h1>
        <p className="muted">Войдите в учетную запись для работы с заданием.</p>
        <Link href="/login" className="btn btn-primary">
          Войти
        </Link>
      </section>
    );
  }

  if (loadError?.status === 404) {
    return (
      <section className="card">
        <h1 className="page-title">404 — Задание не найдено или недоступно</h1>
        <p className="muted">
          Указанное задание отсутствует, либо вы не зачислены на курс этого задания.
        </p>
        <Link href="/courses" className="btn btn-primary">
          К моим курсам
        </Link>
      </section>
    );
  }

  const handleStudentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingWork) return;
    setSubmittingWork(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const created = await apiRequest<SubmissionItem>(
        `/api/v1/assignments/${assignmentId}/submissions`,
        {
          method: 'POST',
          body: { content },
        },
      );
      setContent('');
      setSubmitSuccess(
        `Версия №${created.versionNumber} сохранена сервером${created.isLate ? ' (помечена как просроченная)' : ''}.`,
      );
      await loadSnapshot();
    } catch (err) {
      // Введенный текст в content сохраняется при любой ошибке!
      setSubmitError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'SUBMIT_ERROR', 'Ошибка отправки работы'),
      );
    } finally {
      setSubmittingWork(false);
    }
  };

  const openGradePanel = (sub: SubmissionItem) => {
    setSelectedSub(sub);
    setGradeScore(sub.currentScore ?? sub.maxScore);
    setGradeFeedback(sub.feedback ?? '');
    setGradeReason('');
    setGradeError(null);
    setGradeSuccess(null);
  };

  const handleGradeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSub || grading) return;

    if (
      selectedSub.status === 'graded' &&
      selectedSub.currentScore !== Number(gradeScore)
    ) {
      const ok = window.confirm(
        `Подтвердите изменение оценки версии №${selectedSub.versionNumber} (${selectedSub.currentScore} → ${gradeScore} балл.). Прежняя оценка останется в истории.`,
      );
      if (!ok) return;
    }

    setGrading(true);
    setGradeError(null);
    setGradeSuccess(null);

    try {
      const updated = await apiRequest<SubmissionItem>(
        `/api/v1/submissions/${selectedSub.id}/grade`,
        {
          method: 'POST',
          body: {
            score: Number(gradeScore),
            feedback: gradeFeedback,
            ...(gradeReason.trim() ? { reason: gradeReason.trim() } : {}),
            expectedVersion: selectedSub.version,
          },
        },
      );
      setSelectedSub(updated);
      setGradeReason('');
      setGradeSuccess(
        `Оценка ${updated.currentScore} из ${updated.maxScore} балл. сохранена для версии №${updated.versionNumber}.`,
      );
      await loadSnapshot();
    } catch (err) {
      setGradeError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'GRADE_ERROR', 'Ошибка выставления оценки'),
      );
    } finally {
      setGrading(false);
    }
  };

  const handleToggleAssignmentStatus = async () => {
    if (!assignment) return;
    const nextStatus = assignment.status === 'published' ? 'closed' : 'published';
    const confirmed = window.confirm(
      nextStatus === 'closed'
        ? 'Закрыть прием новых версий работ по этому заданию?'
        : 'Снова открыть прием версий работ по этому заданию?',
    );
    if (!confirmed) return;

    try {
      await apiRequest(`/api/v1/assignments/${assignment.id}`, {
        method: 'PATCH',
        body: {
          status: nextStatus,
          version: assignment.version,
          reason: 'Изменение статуса преподавателем',
        },
      });
      await loadSnapshot();
    } catch (err) {
      setLoadError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'STATUS_ERROR', 'Не удалось изменить статус'),
      );
    }
  };

  const toggleGradeHistory = async (submissionId: string) => {
    if (historySubId === submissionId) {
      setHistorySubId(null);
      return;
    }
    setHistorySubId(submissionId);
    setLoadingHistory(true);
    try {
      const res = await apiRequest<{ items: GradeHistoryRow[] }>(
        `/api/v1/submissions/${submissionId}/grades`,
      );
      setGradeHistory(res.items);
    } catch {
      setGradeHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const isPastDeadline = assignment
    ? Date.now() > new Date(assignment.dueAt).getTime()
    : false;

  return (
    <div>
      <ErrorBanner error={loadError} onRetry={loadSnapshot} />

      {loading && !assignment ? (
        <section className="card">
          <p className="muted">Загрузка данных задания...</p>
        </section>
      ) : (
        assignment && (
          <>
            <section className="card">
              <div className="card-header">
                <div>
                  <Link href={`/courses/${assignment.courseId}`} className="muted-sm">
                    ← Курс {assignment.courseCode}: {assignment.courseTitle}
                  </Link>
                  <h1 className="page-title" style={{ marginTop: '0.25rem' }}>
                    {assignment.title}
                  </h1>
                </div>
                <div className="btn-row" style={{ marginTop: 0 }}>
                  <span
                    className={
                      assignment.status === 'published'
                        ? 'badge badge-success'
                        : 'badge badge-danger'
                    }
                  >
                    {assignment.status === 'published'
                      ? 'Прием работ открыт'
                      : 'Прием работ закрыт'}
                  </span>
                  {isTeacherOrAdmin && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={handleToggleAssignmentStatus}
                    >
                      {assignment.status === 'published'
                        ? 'Закрыть прием'
                        : 'Открыть прием'}
                    </button>
                  )}
                </div>
              </div>

              <div className="pre-content">{assignment.description}</div>

              <p className="muted-sm">
                <strong>Преподаватель:</strong> {assignment.teacherName} •{' '}
                <strong>Срок сдачи:</strong> {formatAlmatyDateTime(assignment.dueAt)} •{' '}
                <strong>Макс. балл:</strong> {assignment.maxScore} балл. •{' '}
                <strong>Лимит попыток:</strong> {assignment.params.maxAttempts} шт. •{' '}
                <strong>Мин. объем:</strong> {assignment.params.minLength} симв. •{' '}
                <strong>После срока:</strong>{' '}
                {assignment.params.allowLate
                  ? 'разрешено с пометкой просрочки'
                  : 'запрещено'}
              </p>
            </section>

            {/* Блок студента: текущий результат и форма сдачи версии */}
            {auth.user.role === 'student' && (
              <div className="grid-2">
                <section className="card">
                  <h2 className="section-title">Форма сдачи новой версии работы</h2>
                  {isPastDeadline && (
                    <div className="alert">
                      <strong>Внимание:</strong> установленный срок сдачи прошел.{' '}
                      {assignment.params.allowLate
                        ? 'Отправка разрешена, но версия получит явную отметку «Просрочена».'
                        : 'Отправка после дедлайна запрещена параметрами задания.'}
                    </div>
                  )}

                  {submitSuccess && (
                    <div className="alert alert-success">{submitSuccess}</div>
                  )}
                  <ErrorBanner
                    error={submitError}
                    onRefreshConflict={loadSnapshot}
                  />

                  <form onSubmit={handleStudentSubmit} noValidate>
                    <div className="form-group">
                      <label htmlFor="submission-content" className="form-label">
                        Текст вашей работы (обязательно, минимум{' '}
                        {assignment.params.minLength} символов)
                      </label>
                      <textarea
                        id="submission-content"
                        className="textarea"
                        required
                        minLength={assignment.params.minLength}
                        maxLength={10000}
                        placeholder={
                          assignment.params.formatHint ||
                          'Введите решение учебного задания...'
                        }
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                      />
                      <span className="form-hint">
                        Введено символов: {content.trim().length} (формат:{' '}
                        {assignment.params.formatHint || 'свободный текст'})
                      </span>
                      {submitError?.fields?.content && (
                        <span className="field-error">
                          {submitError.fields.content}
                        </span>
                      )}
                    </div>

                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={submittingWork}
                    >
                      {submittingWork
                        ? 'Отправка версии...'
                        : 'Отправить новую версию'}
                    </button>
                  </form>
                </section>

                <section className="card">
                  <h2 className="section-title">Ваш текущий результат по заданию</h2>
                  <p className="muted-sm">
                    Правило расчета: учитывается <strong>последняя оцененная версия</strong>,
                    даже если после нее отправлена новая еще не проверенная версия.
                  </p>
                  {summary && summary.effectiveScore !== null ? (
                    <div className="alert alert-success">
                      <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>
                        {summary.effectiveScore} из {summary.maxScore} балл.
                      </div>
                      <div className="muted-sm">
                        Рассчитано по оцененной версии №{summary.gradedVersionNumber} (всего
                        отправлено версий: {summary.latestVersionNumber ?? 0} из{' '}
                        {assignment.params.maxAttempts})
                      </div>
                    </div>
                  ) : (
                    <div className="alert">
                      Пока нет ни одной оцененной версии по этому заданию.
                    </div>
                  )}
                  <Link href="/results" className="btn btn-outline btn-sm">
                    Перейти ко всем личным результатам →
                  </Link>
                </section>
              </div>
            )}

            {/* Панель оценивания выбранной версии для преподавателя */}
            {isTeacherOrAdmin && selectedSub && (
              <section className="card">
                <div className="card-header">
                  <h2 className="section-title">
                    Оценивание: {selectedSub.authorName} — Версия №
                    {selectedSub.versionNumber}
                  </h2>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setSelectedSub(null)}
                  >
                    Закрыть панель
                  </button>
                </div>

                <div className="pre-content">{selectedSub.content}</div>

                {gradeSuccess && (
                  <div className="alert alert-success">{gradeSuccess}</div>
                )}
                <ErrorBanner
                  error={gradeError}
                  onRefreshConflict={loadSnapshot}
                />

                <form onSubmit={handleGradeSubmit} noValidate>
                  <div className="grid-2">
                    <div className="form-group">
                      <label htmlFor="grade-score" className="form-label">
                        Оценка в баллах (обязательно, целое от 0 до{' '}
                        {assignment.maxScore} балл.)
                      </label>
                      <input
                        id="grade-score"
                        type="number"
                        className="input"
                        min={0}
                        max={assignment.maxScore}
                        required
                        value={gradeScore}
                        onChange={(e) => setGradeScore(Number(e.target.value))}
                      />
                      {gradeError?.fields?.score && (
                        <span className="field-error">
                          {gradeError.fields.score}
                        </span>
                      )}
                    </div>

                    {selectedSub.status === 'graded' && (
                      <div className="form-group">
                        <label htmlFor="grade-reason" className="form-label">
                          Причина изменения оценки (обязательно при пересмотре, от 3 симв.)
                        </label>
                        <input
                          id="grade-reason"
                          type="text"
                          className="input"
                          placeholder="Например: Перепроверка после доработки"
                          value={gradeReason}
                          onChange={(e) => setGradeReason(e.target.value)}
                        />
                        {gradeError?.fields?.reason && (
                          <span className="field-error">
                            {gradeError.fields.reason}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="form-group">
                    <label htmlFor="grade-feedback" className="form-label">
                      Комментарий преподавателя (до 2000 символов)
                    </label>
                    <textarea
                      id="grade-feedback"
                      className="textarea"
                      value={gradeFeedback}
                      onChange={(e) => setGradeFeedback(e.target.value)}
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={grading}
                  >
                    {grading ? 'Сохранение оценки...' : 'Выставить оценку'}
                  </button>
                </form>
              </section>
            )}

            {/* Таблица истории версий (студенту) или кабинет оценивания (преподавателю) */}
            <section className="card">
              <div className="card-header">
                <h2 className="section-title">
                  {isTeacherOrAdmin
                    ? 'Кабинет оценивания работ курса'
                    : 'История моих отправленных версий'}
                </h2>
              </div>

              <div className="filter-bar">
                <div className="filter-item">
                  <label htmlFor="sub-q" className="form-label">
                    Поиск {isTeacherOrAdmin ? 'по студенту или тексту' : 'по тексту версии'}
                  </label>
                  <input
                    id="sub-q"
                    type="search"
                    className="input"
                    placeholder="Введите текст..."
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>

                <div className="filter-item">
                  <label htmlFor="sub-status" className="form-label">
                    Статус проверки
                  </label>
                  <select
                    id="sub-status"
                    className="select"
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(
                        e.target.value as '' | 'submitted' | 'graded',
                      );
                      setPage(1);
                    }}
                  >
                    <option value="">Все версии</option>
                    <option value="submitted">Ожидают оценки</option>
                    <option value="graded">Оценены</option>
                  </select>
                </div>

                <div className="filter-item">
                  <label htmlFor="sub-late" className="form-label">
                    Фильтр просрочки
                  </label>
                  <select
                    id="sub-late"
                    className="select"
                    value={lateFilter}
                    onChange={(e) => {
                      setLateFilter(e.target.value as '' | 'true' | 'false');
                      setPage(1);
                    }}
                  >
                    <option value="">Все сроки</option>
                    <option value="true">Только просроченные</option>
                    <option value="false">Сданы вовремя</option>
                  </select>
                </div>
              </div>

              {submissions.length === 0 ? (
                <p className="muted">Версии работ по заданным фильтрам не найдены.</p>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          {isTeacherOrAdmin && <th>Студент</th>}
                          <th>Версия</th>
                          <th>Время отправки</th>
                          <th>Срок</th>
                          <th>Текст работы</th>
                          <th>Оценка</th>
                          <th>Действия</th>
                        </tr>
                      </thead>
                      <tbody>
                        {submissions.map((sub) => (
                          <tr key={sub.id}>
                            {isTeacherOrAdmin && (
                              <td>
                                <strong>{sub.authorName}</strong>
                                <div className="muted-sm">{sub.authorEmail}</div>
                              </td>
                            )}
                            <td>
                              <strong>№{sub.versionNumber}</strong>
                            </td>
                            <td>{formatAlmatyDateTime(sub.submittedAt)}</td>
                            <td>
                              {sub.isLate ? (
                                <span className="badge badge-danger">
                                  Просрочена
                                </span>
                              ) : (
                                <span className="badge badge-success">В срок</span>
                              )}
                            </td>
                            <td>
                              <div className="pre-content" style={{ maxWidth: '420px' }}>
                                {sub.content}
                              </div>
                              {sub.feedback && (
                                <div className="muted-sm">
                                  <strong>Отзыв:</strong> {sub.feedback}
                                </div>
                              )}
                              {historySubId === sub.id && (
                                <div className="alert" style={{ marginTop: '0.5rem' }}>
                                  <strong>Сохраненная история оценок этой версии:</strong>
                                  {loadingHistory ? (
                                    <div className="muted-sm">Загрузка...</div>
                                  ) : gradeHistory.length === 0 ? (
                                    <div className="muted-sm">Оценок еще не было.</div>
                                  ) : (
                                    <ul style={{ margin: '0.35rem 0 0 1.1rem', padding: 0 }}>
                                      {gradeHistory.map((gh) => (
                                        <li key={gh.id} className="muted-sm">
                                          <strong>
                                            {gh.score}/{gh.maxScore} балл.
                                          </strong>{' '}
                                          — {formatAlmatyDateTime(gh.gradedAt)} (
                                          {gh.teacherName})
                                          {gh.feedback ? `: ${gh.feedback}` : ''}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              )}
                            </td>
                            <td>
                              {sub.status === 'graded' ? (
                                <strong>
                                  {sub.currentScore} / {sub.maxScore} балл.
                                </strong>
                              ) : (
                                <span className="badge badge-warn">На проверке</span>
                              )}
                            </td>
                            <td>
                              <div className="btn-row" style={{ marginTop: 0 }}>
                                {isTeacherOrAdmin && (
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => openGradePanel(sub)}
                                  >
                                    {sub.status === 'graded'
                                      ? 'Переоценить'
                                      : 'Оценить'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => toggleGradeHistory(sub.id)}
                                >
                                  История оценок
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {totalSubs > limit && (
                    <div className="pagination-bar">
                      <span className="muted-sm">
                        Стр. {page} • Всего записей: {totalSubs}
                      </span>
                      <div className="btn-row" style={{ marginTop: 0 }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => p - 1)}
                        >
                          Назад
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={page * limit >= totalSubs}
                          onClick={() => setPage((p) => p + 1)}
                        >
                          Вперед
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
