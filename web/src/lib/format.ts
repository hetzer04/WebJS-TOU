export function formatAlmatyDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Almaty',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return `${formatted} (Asia/Almaty)`;
}

export function defaultFutureAlmatyLocalInput(daysAhead = 14): string {
  const target = new Date(Date.now() + daysAhead * 24 * 3600_000);
  // Смещение Asia/Almaty UTC+5 для удобного значения input[type="datetime-local"]
  const shifted = new Date(target.getTime() + 5 * 3600_000);
  return shifted.toISOString().slice(0, 16);
}

export function almatyLocalInputToIso(localValue: string): string {
  if (!localValue) return '';
  if (/Z|[+-]\d{2}:\d{2}$/.test(localValue)) return localValue;
  return `${localValue}:00+05:00`;
}

export function roleLabel(role: string): string {
  if (role === 'teacher') return 'Преподаватель';
  if (role === 'admin') return 'Администратор';
  return 'Студент';
}
