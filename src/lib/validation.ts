// Input validation & payload sanitization synchronized with firebase-blueprint.json

export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const TIME_OR_EMPTY_REGEX = /^$|^([01]\d|2[0-3]):[0-5]\d$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

export const LIMITS = {
  idMax: 128,
  nameMax: 80,
  emailMax: 120,
  usernameMax: 32,
  passwordMin: 6,
  passwordMax: 128,
  departmentMax: 60,
  jobTitleMax: 80,
  notesMax: 300,
  reasonMax: 400,
  reviewerNoteMax: 300,
  periodMax: 20,
  summaryMax: 500,
} as const;

export function sanitizeStr(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function sanitizeEmail(value: string): string {
  const cleaned = value.trim().toLowerCase().slice(0, LIMITS.emailMax);
  return EMAIL_REGEX.test(cleaned) ? cleaned : '';
}

export function normalizeUsername(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, LIMITS.usernameMax);
}

export function isValidUsername(value: string): boolean {
  return USERNAME_REGEX.test(value.trim().toLowerCase());
}

export function usernameToAuthEmail(username: string): string {
  const clean = normalizeUsername(username);
  return `${clean}@employee.tempoledger.app`;
}

export function sanitizeId(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, LIMITS.idMax);
  return cleaned || 'emp_unknown';
}

export function clampNum(value: number, min: number, max: number): number {
  if (Number.isNaN(value) || !Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function parseTimeToMinutes(hhmm: string): number {
  if (!TIME_REGEX.test(hhmm)) return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function calculateWorkedHours(clockIn: string, clockOut: string, breakMinutes: number): number {
  if (!TIME_REGEX.test(clockIn) || !TIME_REGEX.test(clockOut)) return 0;
  const start = parseTimeToMinutes(clockIn);
  let end = parseTimeToMinutes(clockOut);
  if (end < start) {
    // Overnight shift support
    end += 24 * 60;
  }
  const netMinutes = Math.max(0, end - start - clampNum(breakMinutes, 0, 480));
  return Math.round((netMinutes / 60) * 100) / 100;
}

export function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentHHMM(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function determineClockInStatus(clockIn: string, shiftStart: string): 'present' | 'late' {
  const inMin = parseTimeToMinutes(clockIn);
  const shiftMin = parseTimeToMinutes(shiftStart);
  // 15-minute grace period
  return inMin > shiftMin + 15 ? 'late' : 'present';
}

export function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}
