/** Display formatting that never throws and always returns something sensible. */

export const UNKNOWN = '—';

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** Elapsed recording time: 01:23 or 1:02:03. */
export function formatClock(seconds: number | null | undefined): string {
  if (!finite(seconds)) return UNKNOWN;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Card space from kilobytes: "58.4 GB", "812 MB". */
export function formatStorage(kb: number | null | undefined): string {
  if (!finite(kb)) return UNKNOWN;
  const gb = kb / 1_000_000;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(kb / 1_000)} MB`;
}

/** Remaining recording time split for the caller to localise. */
export function splitMinutes(seconds: number | null | undefined): { hours: number; minutes: number } | null {
  if (!finite(seconds)) return null;
  const minutes = Math.floor(seconds / 60);
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/** Wall-clock time for the log: 14:03:07. */
export function formatTime(epochMs: number): string {
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return UNKNOWN;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
