/** Which files of a folder are worth following. */

export type SkipReason = 'hidden' | 'temporary' | 'large' | 'folder' | 'too-many';

export interface Skipped {
  name: string;
  reason: SkipReason;
}

/** More than this is a sign that the wrong folder was chosen. */
export const MAX_FOLLOWED = 100;

const HIDDEN = [/^\./, /^desktop\.ini$/i, /^thumbs\.db$/i];

/** What programs write while they save or run, and the copies they keep of older versions. */
const TEMPORARY = [
  /~$/,
  /^~/,
  /^#.*#$/,
  /@$/,
  /\.(tmp|temp|part|partial|crdownload|download|swp|swo|lock|lck|bak|old|autosave|crswap)$/i,
  // Blender's numbered backups, and what audio programs keep to draw waves.
  /\.blend\d+$/i,
  /\.(asd|reapeaks|pkf|sfk|peak)$/i,
];

/** Null for files that should be followed. */
export function skipReason(name: string): SkipReason | null {
  if (HIDDEN.some((pattern) => pattern.test(name))) return 'hidden';
  if (TEMPORARY.some((pattern) => pattern.test(name))) return 'temporary';
  return null;
}
