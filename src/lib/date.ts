export function calendarDate(now: Date, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function elapsed(start: Date | null, now: Date) {
  if (!start || !(start <= now)) return 'Unknown';
  const minutes = Math.floor((now.getTime() - start.getTime()) / 60000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return Math.floor(hours / 24) + 'd ' + (hours % 24) + 'h';
  if (hours) return hours + 'h ' + (minutes % 60) + 'm';
  return minutes ? minutes + 'm' : '<1m';
}

export function displayTimeZone(value = 'Asia/Jakarta') {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    throw new Error('APP_TIME_ZONE must be a valid time zone, for example Asia/Jakarta.');
  }
}
export function dateFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
    hourCycle: 'h23',
  });
}
export function formatDate(date: Date, timeZone: string) {
  return dateFormatter(timeZone).format(date);
}

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
export function dueDateLabel(date: string | null) {
  return date ? day.format(new Date(date + 'T00:00:00Z')) : '—';
}

// Use the same calendar day as the displayed local time, including around midnight.
export function timestampSearch(search: string, zone: string) {
  const display = dateFormatter(zone);
  const iso = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const query = search.toLowerCase();
  return (date: Date) =>
    display.format(date).toLowerCase().includes(query) ||
    (query.includes('-') && iso.format(date).includes(query));
}
