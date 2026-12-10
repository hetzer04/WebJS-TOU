import Link from 'next/link';

// Server Component главной страницы с описанием ролей и переходом к процессу
export default function HomePage() {
  return (
    <section className="card">
      <h1 className="page-title">Система учета учебных заданий и результатов StudyTrack</h1>
      <p className="muted">
        Преподаватель создает курсы, управляет зачислениями, публикует учебные задания и
        оценивает конкретные версии работ. Зачисленный студент отправляет версии работ и
        отслеживает свои результаты в реальном времени.
      </p>
      <div className="grid-3" style={{ marginTop: '1rem' }}>
        <div className="card" style={{ marginBottom: 0 }}>
          <h2 className="section-title">1. Курсы и задания</h2>
          <p className="muted-sm">
            Иерархические категории с parent_id, оптимистичная защита версий курса и
            вложенные параметры заданий.
          </p>
        </div>
        <div className="card" style={{ marginBottom: 0 }}>
          <h2 className="section-title">2. Версии и оценки</h2>
          <p className="muted-sm">
            Транзакционная сдача версий работ, явная пометка просрочек и расчет текущего
            результата по последней оцененной версии с сохранением истории.
          </p>
        </div>
        <div className="card" style={{ marginBottom: 0 }}>
          <h2 className="section-title">3. Отчеты и потоки</h2>
          <p className="muted-sm">
            Уведомления Socket.IO в двух окнах, GraphQL-запросы, микросервис сводок и
            потоковая выгрузка CSV.
          </p>
        </div>
      </div>
      <div className="btn-row" style={{ marginTop: '1.25rem' }}>
        <Link href="/login" className="btn btn-primary">
          Войти в систему
        </Link>
        <Link href="/register" className="btn btn-outline">
          Регистрация студента
        </Link>
        <Link href="/courses" className="btn btn-secondary">
          Перейти к курсам
        </Link>
      </div>
    </section>
  );
}
