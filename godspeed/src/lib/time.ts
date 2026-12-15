/** Date/time helpers. All "local" helpers use the device's time zone. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function nowISO(now: Date = new Date()): string {
  return now.toISOString();
}

export function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Local calendar date `YYYY-MM-DD` for a Date or ISO string. */
export function localDate(d: Date | string = new Date()): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** Parse `YYYY-MM-DD` as local midnight. */
export function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** Local Date at `HH:mm` on the given local day. */
export function atTime(day: Date | string, hhmm: string): Date {
  const base = typeof day === 'string' ? parseLocalDate(day) : new Date(day);
  const [h, m] = hhmm.split(':').map(Number);
  base.setHours(h ?? 0, m ?? 0, 0, 0);
  return base;
}

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function addMinutes(d: Date, n: number): Date {
  return new Date(d.getTime() + n * MINUTE);
}

export function addLocalDays(s: string, n: number): string {
  return localDate(addDays(parseLocalDate(s), n));
}

/** Monday-based start of week (local). */
export function startOfWeek(d: Date): Date {
  const x = startOfDay(d);
  const dow = (x.getDay() + 6) % 7; // 0 = Monday
  return addDays(x, -dow);
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function minutesBetween(a: Date | string, b: Date | string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / MINUTE);
}

export function daysBetween(a: Date | string, b: Date | string): number {
  return (new Date(b).getTime() - new Date(a).getTime()) / DAY;
}

/** Whole local days from `a`'s date to `b`'s date (calendar difference). */
export function calendarDaysBetween(a: Date | string, b: Date | string): number {
  const da = startOfDay(new Date(a));
  const dbb = startOfDay(new Date(b));
  return Math.round((dbb.getTime() - da.getTime()) / DAY);
}

export function hhmm(d: Date | string): string {
  const x = new Date(d);
  return `${pad(x.getHours())}:${pad(x.getMinutes())}`;
}

export function hhmmToMinutes(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function formatDuration(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '—';
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function weekdayName(i: number): string {
  return WEEKDAYS[i] ?? '';
}

export function formatDate(d: Date | string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  const x = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? parseLocalDate(d) : new Date(d);
  return x.toLocaleDateString(undefined, opts);
}

export function formatTime(d: Date | string): string {
  return new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatDateTime(d: Date | string): string {
  return `${formatDate(d)} · ${formatTime(d)}`;
}

/** Human relative label: "in 3 days", "2 h ago", "today". */
export function relative(target: Date | string, now: Date = new Date()): string {
  const t = new Date(target).getTime();
  const diff = t - now.getTime();
  const abs = Math.abs(diff);
  const future = diff >= 0;
  const fmt = (v: number, unit: string) => (future ? `in ${v} ${unit}` : `${v} ${unit} ago`);
  if (abs < HOUR) return fmt(Math.max(1, Math.round(abs / MINUTE)), 'min');
  if (abs < DAY) return fmt(Math.round(abs / HOUR), 'h');
  const days = calendarDaysBetween(now, target);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export function isoFromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Value for <input type="datetime-local"> from ISO. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${localDate(d)}T${hhmm(d)}`;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function round(n: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
