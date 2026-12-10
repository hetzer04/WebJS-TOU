import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <section className="card">
      <h1 className="page-title">404 — Страница или объект не найдены</h1>
      <p className="muted">
        Запрошенный адрес не существует либо у вашей учетной записи нет доступа к этому
        приватному объекту.
      </p>
      <div className="btn-row">
        <Link href="/courses" className="btn btn-primary">
          К списку моих курсов
        </Link>
        <Link href="/login" className="btn btn-outline">
          На страницу входа
        </Link>
      </div>
    </section>
  );
}
