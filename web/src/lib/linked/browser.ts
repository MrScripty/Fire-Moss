/** The parts of the File System Access API that TypeScript does not know yet. */
import { MAX_ASSET_BYTES } from '../board/items';
import { MAX_FOLLOWED, skipReason, type Skipped } from './files';
import type { FoundFile } from './watcher';

export type Handle = FileSystemFileHandle | FileSystemDirectoryHandle;

interface Permissions {
  queryPermission?(options: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'read' }): Promise<PermissionState>;
}

interface Observer {
  observe(handle: Handle): Promise<void>;
  disconnect(): void;
}

declare global {
  interface Window {
    showOpenFilePicker?(options?: { id?: string }): Promise<FileSystemFileHandle[]>;
    showDirectoryPicker?(options?: {
      id?: string;
      mode?: 'read';
    }): Promise<FileSystemDirectoryHandle>;
    FileSystemObserver?: new (callback: () => void) => Observer;
  }
}

export function canFollow(): boolean {
  return Boolean(window.showDirectoryPicker && window.showOpenFilePicker);
}

/** Null when the person closed the picker without choosing. */
export async function choose(kind: 'file' | 'folder'): Promise<Handle | null> {
  try {
    if (kind === 'folder') {
      return (await window.showDirectoryPicker!({ id: 'fire-moss', mode: 'read' })) ?? null;
    }
    return (await window.showOpenFilePicker!({ id: 'fire-moss' }))[0] ?? null;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}

export async function mayRead(handle: Handle): Promise<boolean> {
  const { queryPermission } = handle as Permissions;
  return ((await queryPermission?.call(handle, { mode: 'read' })) ?? 'granted') === 'granted';
}

/** Only works while handling a click. */
export async function askToRead(handle: Handle): Promise<boolean> {
  const { requestPermission } = handle as Permissions;
  return ((await requestPermission?.call(handle, { mode: 'read' })) ?? 'granted') === 'granted';
}

export interface Listing {
  files: FoundFile[];
  skipped: Skipped[];
}

/** The files that a link follows right now. Folders inside a folder are left out. */
export async function list(handle: Handle): Promise<Listing> {
  if (handle.kind === 'file') {
    return await sorted([{ name: handle.name, open: () => handle.getFile() }]);
  }
  const files: FoundFile[] = [];
  const skipped: Skipped[] = [];
  for await (const entry of handle.values()) {
    const { name } = entry;
    const reason = skipReason(name) ?? (entry.kind === 'directory' ? 'folder' : null);
    if (reason) skipped.push({ name, reason });
    else files.push({ name, open: () => (entry as FileSystemFileHandle).getFile() });
  }
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const many = files
    .splice(MAX_FOLLOWED)
    .map(({ name }): Skipped => ({ name, reason: 'too-many' }));
  const listing = await sorted(files);
  return { files: listing.files, skipped: [...skipped, ...listing.skipped, ...many] };
}

/** Sets aside files that are too large for the board. */
async function sorted(files: FoundFile[]): Promise<Listing> {
  const listing: Listing = { files: [], skipped: [] };
  for (const file of files) {
    // One that cannot be opened now is reported by the watcher, and tried again.
    const size = await file.open().then(
      (opened) => opened.size,
      () => 0,
    );
    if (size > MAX_ASSET_BYTES) listing.skipped.push({ name: file.name, reason: 'large' });
    else listing.files.push(file);
  }
  return listing;
}

/** Calls back when something was saved, where the browser can tell. Returns how to stop, or null. */
export async function observe(handle: Handle, changed: () => void): Promise<(() => void) | null> {
  if (!window.FileSystemObserver) return null;
  try {
    const observer = new window.FileSystemObserver(changed);
    await observer.observe(handle);
    return () => observer.disconnect();
  } catch {
    // Not for every kind of drive. Looking at the times of the files still works.
    return null;
  }
}
