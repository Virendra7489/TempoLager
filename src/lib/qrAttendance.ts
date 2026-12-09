import QRCode from 'qrcode';
import type { AttendanceRecord } from '../types';
import { getTodayDateStr, sanitizeId, TIME_REGEX } from './validation';

export const QR_SCAN_COOLDOWN_MINUTES = 60;
export const QR_SCAN_COOLDOWN_MS = QR_SCAN_COOLDOWN_MINUTES * 60 * 1000;
const QR_COOLDOWN_STORAGE_PREFIX = 'tempoledger_qr_last_scan_';

export interface QrCooldownStatus {
  blocked: boolean;
  lastScanMs: number | null;
  lastScanTimeLabel: string;
  nextAllowedMs: number | null;
  nextAllowedTimeLabel: string;
  remainingMinutes: number;
}

function formatTimeLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function parseDateAndTimeMs(dateStr: string, hhmm: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !TIME_REGEX.test(hhmm)) {
    return null;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function recordQrScanTimestamp(uid: string, timestampMs = Date.now()): void {
  try {
    const key = `${QR_COOLDOWN_STORAGE_PREFIX}${sanitizeId(uid)}`;
    window.localStorage.setItem(key, String(timestampMs));
  } catch {
    // Ignore storage unavailability
  }
}

export function getRecordedQrScanTimestamp(uid: string): number | null {
  try {
    const key = `${QR_COOLDOWN_STORAGE_PREFIX}${sanitizeId(uid)}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function getQrCooldownStatus(
  uid: string,
  todayRecord: AttendanceRecord | null,
  nowMs = Date.now()
): QrCooldownStatus {
  const candidates: number[] = [];

  const localScanMs = getRecordedQrScanTimestamp(uid);
  if (localScanMs !== null && localScanMs <= nowMs + 60_000) {
    candidates.push(localScanMs);
  }

  if (todayRecord && todayRecord.notes && todayRecord.notes.includes('QR check-')) {
    if (todayRecord.updatedAt && typeof todayRecord.updatedAt.toMillis === 'function') {
      candidates.push(todayRecord.updatedAt.toMillis());
    } else {
      const parsedMs = parseDateAndTimeMs(
        todayRecord.date,
        todayRecord.clockOut || todayRecord.clockIn
      );
      if (parsedMs !== null) {
        candidates.push(parsedMs);
      }
    }
  }

  if (candidates.length === 0) {
    return {
      blocked: false,
      lastScanMs: null,
      lastScanTimeLabel: '',
      nextAllowedMs: null,
      nextAllowedTimeLabel: '',
      remainingMinutes: 0,
    };
  }

  const lastScanMs = Math.max(...candidates);
  const nextAllowedMs = lastScanMs + QR_SCAN_COOLDOWN_MS;
  const diffMs = nextAllowedMs - nowMs;

  if (diffMs > 0) {
    const remainingMinutes = Math.max(1, Math.ceil(diffMs / 60_000));
    return {
      blocked: true,
      lastScanMs,
      lastScanTimeLabel: formatTimeLabel(lastScanMs),
      nextAllowedMs,
      nextAllowedTimeLabel: formatTimeLabel(nextAllowedMs),
      remainingMinutes,
    };
  }

  return {
    blocked: false,
    lastScanMs,
    lastScanTimeLabel: formatTimeLabel(lastScanMs),
    nextAllowedMs,
    nextAllowedTimeLabel: formatTimeLabel(nextAllowedMs),
    remainingMinutes: 0,
  };
}

export interface StationQrPayload {
  app: 'tempoledger';
  kind: 'station';
  date: string;
  station: string;
}

export interface EmployeeQrPayload {
  app: 'tempoledger';
  kind: 'employee';
  uid: string;
  name: string;
}

export type ParsedQrPayload =
  | { valid: true; payload: StationQrPayload | EmployeeQrPayload }
  | { valid: false; error: string };

export function buildStationQrString(stationName: string, date = getTodayDateStr()): string {
  const cleanStation = stationName.trim().slice(0, 60) || 'Main Office';
  const payload: StationQrPayload = {
    app: 'tempoledger',
    kind: 'station',
    date,
    station: cleanStation,
  };
  return JSON.stringify(payload);
}

export function buildEmployeeQrString(uid: string, name: string): string {
  const payload: EmployeeQrPayload = {
    app: 'tempoledger',
    kind: 'employee',
    uid: sanitizeId(uid),
    name: name.trim().slice(0, 80),
  };
  return JSON.stringify(payload);
}

export function parseQrPayload(rawText: string): ParsedQrPayload {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { valid: false, error: 'Empty QR code data.' };
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && parsed.app === 'tempoledger') {
      if (parsed.kind === 'station' && typeof parsed.date === 'string') {
        return {
          valid: true,
          payload: {
            app: 'tempoledger',
            kind: 'station',
            date: parsed.date,
            station: typeof parsed.station === 'string' && parsed.station ? parsed.station : 'Main Office',
          },
        };
      }
      if (parsed.kind === 'employee' && typeof parsed.uid === 'string' && parsed.uid.length > 0) {
        return {
          valid: true,
          payload: {
            app: 'tempoledger',
            kind: 'employee',
            uid: sanitizeId(parsed.uid),
            name: typeof parsed.name === 'string' ? parsed.name : 'Employee',
          },
        };
      }
    }
  } catch {
    // Support compact colon format as fallback
  }

  if (trimmed.startsWith('TEMPOLEDGER:STATION:')) {
    const parts = trimmed.split(':');
    const date = parts[2] || getTodayDateStr();
    const station = parts[3] || 'Main Office';
    return {
      valid: true,
      payload: { app: 'tempoledger', kind: 'station', date, station },
    };
  }

  if (trimmed.startsWith('TEMPOLEDGER:EMP:')) {
    const uid = trimmed.replace('TEMPOLEDGER:EMP:', '').trim();
    if (uid) {
      return {
        valid: true,
        payload: { app: 'tempoledger', kind: 'employee', uid: sanitizeId(uid), name: 'Employee' },
      };
    }
  }

  return { valid: false, error: 'Unrecognized QR code. Please scan a valid TempoLedger attendance QR.' };
}

export async function generateQrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 320,
    margin: 2,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
    errorCorrectionLevel: 'M',
  });
}
