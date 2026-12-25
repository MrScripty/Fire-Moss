/** Times and levels, as people read and hear them. */
import { RATE, SILENT } from './arrangement';

/** `1:02.35` */
export function clock(samples: number, digits = 2): string {
  const factor = 10 ** digits;
  // Cut off and not rounded, so that no clock shows 60 seconds.
  const parts = Math.floor((Math.max(0, samples) / RATE) * factor + 1e-6);
  const seconds = Math.floor(parts / factor);
  const rest = digits > 0 ? `.${String(parts % factor).padStart(digits, '0')}` : '';
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const minutes = h > 0 ? `${h}:${String(m).padStart(2, '0')}` : String(m);
  return `${minutes}:${String(s).padStart(2, '0')}${rest}`;
}

/** For someone who hears it: `1 minute 2.4 seconds`. */
export function spoken(samples: number): string {
  const tenths = Math.round((Math.max(0, samples) / RATE) * 10);
  const [minutes, seconds] = [Math.floor(tenths / 600), (tenths % 600) / 10];
  const words = seconds === 1 ? '1 second' : `${seconds} seconds`;
  if (minutes === 0) return words;
  return `${minutes} minute${minutes === 1 ? '' : 's'}${seconds > 0 ? ` ${words}` : ''}`;
}

export function decibels(level: number): string {
  if (level <= SILENT) return 'Silent';
  const rounded = Math.round(level * 10) / 10 || 0;
  return `${rounded > 0 ? '+' : rounded < 0 ? '\u2212' : ''}${Math.abs(rounded).toFixed(1)} dB`;
}
