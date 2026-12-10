'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuthSession } from '@/components/AppShell';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ApiClientError, apiRequest } from '@/lib/api';

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  parentName: string | null;
  archived: boolean;
  version: number;
}

interface CourseRow {
  id: string;
  title: string;
  description: string;
  code: string;
  categoryId: string;
  categoryName: string;
  teacherName: string;
  status: 'active' | 'archived';
  startDate: string;
  version: number;
}

export default function CoursesPage() {
  const auth = useAuthSession();
  const isTeacherOrAdmin =
    auth.user?.role === 'teacher' || auth.user?.role === 'admin';

  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'archived'>('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [categories, setCategories] = useState<CategoryRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<ApiClientError | null>(null);

  // Форма создания курса
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [startDate, setStartDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [creatingCourse, setCreatingCourse] = useState(false);
  const [courseFormError, setCourseFormError] = useState<ApiClientError | null>(
    null,
  );
  const [courseSuccess, setCourseSuccess] = useState<string | null>(null);

  // Форма справочника категорий с parentId
  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catParentId, setCatParentId] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [catError, setCatError] = useState<ApiClientError | null>(null);
  const [catSuccess, setCatSuccess] = useState<string | null>(null);

  const limit = 10;

  const loadData = useCallback(async () => {
    if (!auth.user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setListError(null);

    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (q.trim()) qs.set('q', q.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (categoryFilter) qs.set('categoryId', categoryFilter);

      const [coursesRes, catsRes] = await Promise.all([
        apiRequest<{ items: CourseRow[]; total: number }>(
          `/api/v1/courses?${qs.toString()}`,
        ),
        apiRequest<{ items: CategoryRow[] }>(
          '/api/v1/categories?page=1&limit=100',
        ),
      ]);

      setCourses(coursesRes.items);
      setTotal(coursesRes.total);
      setCategories(catsRes.items);
      if (!categoryId && catsRes.items.length > 0) {
        setCategoryId(catsRes.items[0].id);
      }
    } catch (err) {
      setListError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'LOAD_ERROR', 'Ошибка загрузки курсов'),
      );
    } finally {
      setLoading(false);
    }
  }, [auth.user, page, q, statusFilter, categoryFilter, categoryId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!auth.user) {
    return (
      <section className="card">
        <h1 className="page-title">Мои курсы</h1>
        <p className="muted">Войдите в систему, чтобы увидеть свои учебные курсы.</p>
        <Link href="/login" className="btn btn-primary">
          Перейти ко входу
        </Link>
      </section>
    );
  }

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingCourse) return;
    setCreatingCourse(true);
    setCourseFormError(null);
    setCourseSuccess(null);

    try {
      const created = await apiRequest<CourseRow>('/api/v1/courses', {
        method: 'POST',
        body: {
          title,
          code,
          description,
          categoryId,
          startDate,
        },
      });
      setTitle('');
      setCode('');
      setDescription('');
      setCourseSuccess(`Курс «${created.title}» (${created.code}) успешно создан.`);
      await loadData();
    } catch (err) {
      setCourseFormError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'CREATE_ERROR', 'Не удалось создать курс'),
      );
    } finally {
      setCreatingCourse(false);
    }
  };

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingCat) return;
    setCreatingCat(true);
    setCatError(null);
    setCatSuccess(null);

    try {
      const created = await apiRequest<CategoryRow>('/api/v1/categories', {
        method: 'POST',
        body: {
          name: catName,
          slug: catSlug,
          parentId: catParentId || null,
        },
      });
      setCatName('');
      setCatSlug('');
      setCatParentId('');
      setCatSuccess(`Категория «${created.name}» добавлена в справочник.`);
      await loadData();
    } catch (err) {
      setCatError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'CAT_ERROR', 'Ошибка создания категории'),
      );
    } finally {
      setCreatingCat(false);
    }
  };

  const handleArchiveCategory = async (cat: CategoryRow) => {
    const confirmed = window.confirm(
      `Архивировать категорию «${cat.name}»? История привязанных курсов будет сохранена.`,
    );
    if (!confirmed) return;
    setCatError(null);
    setCatSuccess(null);

    try {
      await apiRequest(`/api/v1/categories/${cat.id}`, {
        method: 'PATCH',
        body: { archived: true, version: cat.version },
      });
      setCatSuccess(`Категория «${cat.name}» переведена в архив.`);
      await loadData();
    } catch (err) {
      setCatError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError(500, 'ARCHIVE_ERROR', 'Не удалось архивировать категорию'),
      );
    }
  };

  return (
    <div>
      <section className="card">
        <div className="card-header">
          <div>
            <h1 className="page-title">Мои курсы</h1>
            <p className="muted-sm">
              {isTeacherOrAdmin
                ? 'Ваши собственные курсы преподавателя и управление учебным процессом'
                : 'Курсы, на которые вы активно зачислены преподавателем'}
            </p>
          </div>
          {auth.user.role === 'student' && (
            <Link href="/results" className="btn btn-secondary">
              Сводка моих результатов
            </Link>
          )}
        </div>

        <div className="filter-bar">
          <div className="filter-item">
            <label htmlFor="filter-q" className="form-label">
              Поиск по названию или коду
            </label>
            <input
              id="filter-q"
              type="search"
              className="input"
              placeholder="Например: JS-306"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="filter-item">
            <label htmlFor="filter-cat" className="form-label">
              Предметный фильтр: категория
            </label>
            <select
              id="filter-cat"
              className="select"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Все категории</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentName ? `${c.parentName} → ${c.name}` : c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-item">
            <label htmlFor="filter-status" className="form-label">
              Статус курса
            </label>
            <select
              id="filter-status"
              className="select"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as '' | 'active' | 'archived');
                setPage(1);
              }}
            >
              <option value="">Все статусы</option>
              <option value="active">Активные</option>
              <option value="archived">Архивные</option>
            </select>
          </div>
        </div>

        <ErrorBanner error={listError} onRetry={loadData} />

        {loading ? (
          <p className="muted">Загрузка списка курсов...</p>
        ) : courses.length === 0 ? (
          <div className="alert">
            <p style={{ margin: 0 }}>
              Курсы по выбранным условиям не найдены (пустой список).
            </p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Код</th>
                    <th>Название курса</th>
                    <th>Категория</th>
                    <th>Преподаватель</th>
                    <th>Дата старта</th>
                    <th>Статус</th>
                    <th>Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {courses.map((course) => (
                    <tr key={course.id}>
                      <td>
                        <strong>{course.code}</strong>
                      </td>
                      <td>
                        <Link href={`/courses/${course.id}`}>
                          <strong>{course.title}</strong>
                        </Link>
                        {course.description && (
                          <div className="muted-sm">{course.description}</div>
                        )}
                      </td>
                      <td>{course.categoryName}</td>
                      <td>{course.teacherName}</td>
                      <td>{course.startDate}</td>
                      <td>
                        <span
                          className={
                            course.status === 'active'
                              ? 'badge badge-success'
                              : 'badge badge-neutral'
                          }
                        >
                          {course.status === 'active' ? 'Активен' : 'Архив'}
                        </span>
                      </td>
                      <td>
                        <div className="btn-row" style={{ marginTop: 0 }}>
                          <Link
                            href={`/courses/${course.id}`}
                            className="btn btn-primary btn-sm"
                          >
                            Открыть
                          </Link>
                          <Link
                            href={`/courses/${course.id}/report`}
                            className="btn btn-outline btn-sm"
                          >
                            Отчет
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pagination-bar">
              <span className="muted-sm">
                Показано {courses.length} из {total} курсов (стр. {page})
              </span>
              {total > limit && (
                <div className="btn-row" style={{ marginTop: 0 }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Предыдущая
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={page * limit >= total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Следующая
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {isTeacherOrAdmin && (
        <div className="grid-2">
          <section className="card">
            <h2 className="section-title">Создать учебный курс</h2>
            {courseSuccess && (
              <div className="alert alert-success">{courseSuccess}</div>
            )}
            <ErrorBanner error={courseFormError} />

            <form onSubmit={handleCreateCourse} noValidate>
              <div className="form-group">
                <label htmlFor="course-title" className="form-label">
                  Название курса (обязательно, 3–120 символов)
                </label>
                <input
                  id="course-title"
                  type="text"
                  className="input"
                  required
                  minLength={3}
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                {courseFormError?.fields?.title && (
                  <span className="field-error">{courseFormError.fields.title}</span>
                )}
              </div>

              <div className="grid-2">
                <div className="form-group">
                  <label htmlFor="course-code" className="form-label">
                    Код курса (3–24 латинских/цифр)
                  </label>
                  <input
                    id="course-code"
                    type="text"
                    className="input"
                    required
                    placeholder="WEB-2026"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  {courseFormError?.fields?.code && (
                    <span className="field-error">{courseFormError.fields.code}</span>
                  )}
                </div>

                <div className="form-group">
                  <label htmlFor="course-start" className="form-label">
                    Календарная дата старта (YYYY-MM-DD)
                  </label>
                  <input
                    id="course-start"
                    type="date"
                    className="input"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                  {courseFormError?.fields?.startDate && (
                    <span className="field-error">
                      {courseFormError.fields.startDate}
                    </span>
                  )}
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="course-category" className="form-label">
                  Категория курса (обязательно)
                </label>
                <select
                  id="course-category"
                  className="select"
                  required
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <option value="">Выберите категорию...</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.parentName ? `${c.parentName} → ${c.name}` : c.name}
                    </option>
                  ))}
                </select>
                {courseFormError?.fields?.categoryId && (
                  <span className="field-error">
                    {courseFormError.fields.categoryId}
                  </span>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="course-desc" className="form-label">
                  Описание курса (до 4000 символов)
                </label>
                <textarea
                  id="course-desc"
                  className="textarea"
                  maxLength={4000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={creatingCourse}
              >
                {creatingCourse ? 'Сохранение...' : 'Создать курс'}
              </button>
            </form>
          </section>

          <section className="card">
            <h2 className="section-title">
              Справочник категорий курсов (иерархия parent_id)
            </h2>
            {catSuccess && <div className="alert alert-success">{catSuccess}</div>}
            <ErrorBanner error={catError} onRefreshConflict={loadData} />

            <form onSubmit={handleCreateCategory} noValidate>
              <div className="form-group">
                <label htmlFor="cat-name" className="form-label">
                  Название категории (3–120 символов)
                </label>
                <input
                  id="cat-name"
                  type="text"
                  className="input"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                />
              </div>

              <div className="grid-2">
                <div className="form-group">
                  <label htmlFor="cat-slug" className="form-label">
                    Slug (латиница и дефис)
                  </label>
                  <input
                    id="cat-slug"
                    type="text"
                    className="input"
                    required
                    placeholder="frontend-react"
                    value={catSlug}
                    onChange={(e) => setCatSlug(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="cat-parent" className="form-label">
                    Родительская категория (parent_id)
                  </label>
                  <select
                    id="cat-parent"
                    className="select"
                    value={catParentId}
                    onChange={(e) => setCatParentId(e.target.value)}
                  >
                    <option value="">Корневая категория (нет)</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-secondary"
                disabled={creatingCat}
              >
                {creatingCat ? 'Добавление...' : 'Добавить категорию'}
              </button>
            </form>

            <div className="table-wrap" style={{ marginTop: '1rem' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Категория</th>
                    <th>Родитель</th>
                    <th>Действие</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.name} <span className="muted-sm">({c.slug})</span>
                      </td>
                      <td>{c.parentName ?? '—'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => handleArchiveCategory(c)}
                        >
                          В архив
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
