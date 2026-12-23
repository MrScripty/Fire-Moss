/**
 * Saves a whole board, files included, as one `.firemoss` file.
 *
 * Layout: magic, header length (u32 LE), JSON header, then the Yjs document
 * and each asset back to back, in the order and sizes the header lists.
 */
import * as Y from 'yjs';
import { assetHash, finite, isRecord } from './decode';

const MAGIC = 'FIREMOSS1';
const MAX_HEADER = 4 * 1024 * 1024;

export interface Backup {
  document: Uint8Array;
  assets: { hash: string; blob: Blob }[];
}

export function writeBackup(doc: Y.Doc, assets: Backup['assets']): Blob {
  const document = Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>;
  const header = new TextEncoder().encode(
    JSON.stringify({
      document: document.length,
      assets: assets.map(({ hash, blob }) => ({ hash, size: blob.size })),
    }),
  );
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length, true);
  return new Blob([MAGIC, length, header, document, ...assets.map(({ blob }) => blob)]);
}

/** Rejects files that are damaged or are not backups. */
export async function readBackup(file: Blob): Promise<Backup> {
  const damaged = () => new Error('This is not a Fire Moss board, or the file is damaged');
  const start = MAGIC.length + 4;
  if ((await file.slice(0, MAGIC.length).text()) !== MAGIC || file.size < start) throw damaged();
  const headerSize = new DataView(await file.slice(MAGIC.length, start).arrayBuffer()).getUint32(
    0,
    true,
  );
  if (headerSize > MAX_HEADER) throw damaged();

  let header: unknown;
  try {
    header = JSON.parse(await file.slice(start, start + headerSize).text());
  } catch {
    throw damaged();
  }
  if (!isRecord(header) || !Array.isArray(header.assets)) throw damaged();

  let offset = start + headerSize;
  const take = (size: unknown): Blob => {
    const length = finite(size, 0, file.size - offset);
    if (length === null) throw damaged();
    offset += length;
    return file.slice(offset - length, offset);
  };
  const document = new Uint8Array(await take(header.document).arrayBuffer());
  const assets = header.assets.map((entry: unknown) => {
    const hash = isRecord(entry) ? assetHash(entry.hash) : null;
    if (!hash || !isRecord(entry)) throw damaged();
    return { hash, blob: take(entry.size) };
  });
  return { document, assets };
}
