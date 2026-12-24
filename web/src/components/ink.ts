import { PLAIN_INK, TONES } from '../lib/board/items';

/** How to draw a stored colour. */
export function inkColor(stored: string): string {
  return stored === PLAIN_INK ? 'var(--plain-ink)' : stored;
}

export const INKS = [
  { label: 'Plain ink', value: PLAIN_INK },
  { label: 'Crimson ink', value: '#b3203a' },
  { label: 'Orange ink', value: '#d9731a' },
  { label: 'Green ink', value: '#3f8a3c' },
  { label: 'Blue ink', value: '#1f6fae' },
  { label: 'Violet ink', value: '#7a3fa0' },
  { label: 'White ink', value: '#ffffff' },
] as const;

export const INK_SIZES = [
  { name: 'Fine', size: 2.5 },
  { name: 'Medium', size: 5 },
  { name: 'Thick', size: 11 },
  { name: 'Marker', size: 24 },
] as const;

export const BACKGROUNDS = TONES.map((tone) => ({
  label: `${tone === 'clear' ? 'No' : tone[0]!.toUpperCase() + tone.slice(1)} background`,
  value: tone,
  tone,
}));
