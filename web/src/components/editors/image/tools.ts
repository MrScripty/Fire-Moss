import type { Mode, Tool } from '../../../lib/editors/image/editing.svelte';
import type { IconName } from '../../Icon.svelte';

/** The same letters as on the board, where the board has the tool. */
export const TOOL_KEYS: Record<Tool, string> = {
  select: 'v',
  pen: 'p',
  highlighter: 'h',
  text: 't',
  arrow: 'a',
  line: 'l',
  box: 'r',
  ellipse: 'o',
  cover: 'c',
};

export const MODE_BUTTONS: { mode: Mode; name: string; icon: IconName }[] = [
  { mode: 'crop', name: 'Crop', icon: 'crop' },
  { mode: 'adjust', name: 'Adjust', icon: 'adjust' },
  { mode: 'draw', name: 'Draw', icon: 'pen' },
  { mode: 'layers', name: 'Layers', icon: 'layers' },
];
