import type { RecurrenceType } from '../api/types';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Compute logical "today" (YYYY-MM-DD) respecting the night-owl day reset hour.
 * E.g. at 1:30 AM with dayResetHour = 4, logical today is still yesterday.
 */
export function getLogicalToday(dayResetHour = 4, now = new Date()): string {
  const shifted = new Date(now.getTime() - dayResetHour * 60 * 60 * 1000);
  return formatLocalDate(shifted);
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function addDays(iso: string, delta: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + delta);
  return formatLocalDate(d);
}

export function startOfWeekMonday(iso: string): string {
  const d = parseIsoDate(iso);
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return formatLocalDate(d);
}

export function diffDays(aIso: string, bIso: string): number {
  const a = parseIsoDate(aIso);
  const b = parseIsoDate(bIso);
  return Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
}

export function formatFullDayHeading(iso: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

export function formatShortDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatWeekdayShort(iso: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short' });
}

export function formatRelativeDayLabel(iso: string, today: string): string {
  const delta = diffDays(today, iso);
  if (delta === 0) return 'Today';
  if (delta === -1) return 'Yesterday';
  if (delta === 1) return 'Tomorrow';
  return formatShortDate(iso);
}

export function formatRolloverBadge(fromIso: string, today: string): string {
  const delta = diffDays(fromIso, today);
  if (delta === 1) return 'From yesterday';
  if (delta > 1 && delta <= 6) {
    return `From ${formatWeekdayShort(fromIso)}`;
  }
  return `From ${formatShortDate(fromIso)}`;
}

export function formatTimeShort(rfc3339: string | null): string {
  if (!rfc3339) return '';
  const d = new Date(rfc3339);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export function formatRecurrenceLabel(
  recType: RecurrenceType | null,
  interval: number | null,
  days: number[] | null,
  monthDay: number | null
): string {
  switch (recType) {
    case 'daily':
      return 'Daily';
    case 'weekdays':
      return 'Weekdays';
    case 'specific_days':
      if (!days || days.length === 0) return 'Weekly';
      return days.map((d) => DAY_NAMES[d] ?? '').filter(Boolean).join(' · ');
    case 'every_n_days': {
      const n = interval ?? 2;
      return n === 1 ? 'Daily' : `Every ${n} days`;
    }
    case 'monthly_day':
      return `Monthly (${ordinal(monthDay ?? 1)})`;
    case 'after_completion': {
      const n = interval ?? 3;
      return n === 1 ? '1 day after done' : `${n} days after done`;
    }
    default:
      return '';
  }
}

export function formatHourLabel(hour: number): string {
  if (hour === 0) return '12:00 AM (Midnight)';
  return `${hour}:00 AM`;
}
