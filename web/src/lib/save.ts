/** Saving things from a board to the computer. */
import { downloadZip } from 'client-zip';
import type { AssetLibrary } from './assets/library.svelte';
import type { FileLike, Item } from './board/items';
import { Sheet } from './sheet/formula';
import { tableOf, toCsv, toMarkdownTable } from './sheet/grid';

export interface Saved {
  name: string;
  data: Blob;
}

export function canSave(item: Item): boolean {
  return 'asset' in item || item.type === 'gallery' || item.type === 'note';
}

/** The words in an item, for a model to read. Spreadsheets give their results. */
export function itemText(item: Item): string {
  if (item.type === 'shape') return item.text;
  if (item.type !== 'note') return '';
  if (item.view === 'text') return item.text;
  const sheet = new Sheet(item.cells);
  return toMarkdownTable(tableOf(item.cells, (ref) => sheet.text(ref)));
}

/** The files behind an item. Waits for any that have not been downloaded yet. */
export async function filesFor(item: Item, assets: AssetLibrary): Promise<Saved[]> {
  if (item.type === 'gallery') return assetFiles(item.members, assets);
  if ('asset' in item) return assetFiles([item], assets);
  if (item.type !== 'note') return [];
  if (item.view === 'sheet') {
    const sheet = new Sheet(item.cells);
    const csv = toCsv(tableOf(item.cells, (ref) => sheet.text(ref)));
    // The mark makes spreadsheet programs read accented letters correctly.
    return [{ name: 'spreadsheet.csv', data: new Blob(['\ufeff', csv], { type: 'text/csv' }) }];
  }
  return [{ name: `${titleOf(item.text)}.md`, data: new Blob([item.text]) }];
}

export async function assetFiles(items: FileLike[], assets: AssetLibrary): Promise<Saved[]> {
  return Promise.all(
    items.map(async ({ asset, name }) => ({ name, data: await assets.load(asset, name) })),
  );
}

/** Hands files to the browser, several of them as one zip file. */
export async function saveFiles(files: Saved[], archive: string): Promise<void> {
  const [only] = files;
  if (!only) return;
  if (files.length === 1) saveBlob(only.data, only.name);
  else saveBlob(await zip(files), `${archive}.zip`);
}

export function zip(files: Saved[]): Promise<Blob> {
  const names = uniqueNames(files.map(({ name }) => name));
  return downloadZip(files.map(({ data }, i) => ({ name: names[i]!, input: data }))).blob();
}

/** `photo.png`, `photo (2).png`, and so on. Folders in names are dropped. */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((given) => {
    const name = given.split(/[\\/]/).at(-1)!.trim() || 'file';
    const dot = name.lastIndexOf('.');
    const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n += 1) unique = `${stem} (${n})${extension}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}

export function saveBlob(data: Blob, name: string): void {
  // The generic type stops the browser from opening the file as a page.
  const url = URL.createObjectURL(data.slice(0, data.size, 'application/octet-stream'));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A file name from the first line that has letters or digits in it. */
export function titleOf(text: string, otherwise = 'note'): string {
  for (const line of text.split('\n')) {
    const name = fileName(line);
    if (/[\p{L}\p{N}]/u.test(name)) return name;
  }
  return otherwise;
}

export function fileName(title: string): string {
  return title
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 60)
    .trim();
}
