/** Which files can be edited on the board, and with what. */
import type { Component } from 'svelte';
import { isFileLike, type FileLike, type FileLikeType, type Item } from './board/items';

export interface EditorProps {
  /** The file to edit. It can be deleted by someone while the editor is open. */
  id: string;
  onClose: () => void;
}

type Load = () => Promise<{ default: Component<EditorProps> }>;

/** Loaded when they are first used, as many people never edit a file. */
export const EDITORS: Partial<Record<FileLikeType, Load>> = {
  image: () => import('../components/editors/image/ImageEditor.svelte'),
  audio: () => import('../components/editors/audio/AudioEditor.svelte'),
};

/** The file that editing this item is about: itself, or what a gallery shows. */
export function editable(item: Item): FileLike | null {
  const file =
    item.type === 'gallery'
      ? (item.members.find(({ id }) => id === item.current) ?? item.members[0])
      : item;
  return file && isFileLike(file) && EDITORS[file.type] ? file : null;
}
