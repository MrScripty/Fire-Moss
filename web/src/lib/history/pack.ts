/**
 * The file that holds a moment: what was on the board, compressed.
 *
 * It holds the items and nothing else. The complete document would carry along
 * everything that was ever deleted, the comments, and the list of moments
 * itself, and would grow with each one.
 *
 * Layout: magic, the id of the moment, then the gzipped Yjs update. The id makes
 * every such file belong to one moment only, so it can be removed with it.
 */
import * as decoding from 'lib0/decoding';
import * as Y from 'yjs';
import { assetsIn, createEntry, readFields } from './stored';

const MAGIC = 'FIREMOSSMOMENT1';
const ID_LENGTH = 36;
const HEADER = MAGIC.length + ID_LENGTH;

export const MAX_FILE_BYTES = 16 * 1024 * 1024;
/** Checked while unpacking: a few kilobytes can unpack to gigabytes. */
export const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
/** Each takes memory of its own, however few bytes it was made from. */
const MAX_PARTS = 1_000_000;
/** The only author in a moment, so that the same contents always give the same bytes. */
const WRITER = 1;

/** Never part of a moment: a screen ends by itself, and playing a clip changes nothing. */
const PASSING_TYPE = 'screen';
const PASSING_FIELD = 'playback';

export interface Capture {
  document: Uint8Array<ArrayBuffer>;
  /** The files that the items refer to, by hash. */
  files: string[];
  ids: ReadonlySet<string>;
}

/** Notes down what is on the board right now. */
export function capture(doc: Y.Doc): Capture {
  const items: Y.Map<unknown> = doc.getMap('items');
  const copy = new Y.Doc();
  copy.clientID = WRITER;
  const files = new Set<string>();
  const ids = new Set<string>();
  copy.transact(() => {
    const target = copy.getMap('items');
    for (const id of [...items.keys()].sort()) {
      const entry = items.get(id);
      if (!(entry instanceof Y.Map) || entry.get('type') === PASSING_TYPE) continue;
      const fields = readFields(entry);
      fields.delete(PASSING_FIELD);
      assetsIn(fields, files);
      target.set(id, createEntry(fields));
      ids.add(id);
    }
  });
  const document = Y.encodeStateAsUpdate(copy) as Uint8Array<ArrayBuffer>;
  copy.destroy();
  return { document, files: [...files], ids };
}

/** Equal for equal contents, on every computer. */
export async function fingerprint(document: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', document));
  return [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Throws when the board is too large to keep moments of. */
export async function pack(
  id: string,
  document: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new Error('There is too much on this board to keep moments of it');
  if (document.length > MAX_DOCUMENT_BYTES) throw tooLarge();
  const stream = new Blob([document]).stream().pipeThrough(new CompressionStream('gzip'));
  const file = new Blob([MAGIC, id, await new Response(stream).arrayBuffer()]);
  if (file.size > MAX_FILE_BYTES) throw tooLarge();
  return new Uint8Array(await file.arrayBuffer());
}

/** Tells the file of this moment from any other file, which must never be treated as one. */
export async function isMomentFile(file: Blob, id: string): Promise<boolean> {
  return file.size <= MAX_FILE_BYTES && (await file.slice(0, HEADER).text()) === MAGIC + id;
}

/** Rejects what is damaged, or made to take more memory than a board needs. */
export async function unpack(file: Blob, id: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  try {
    if (!(await isMomentFile(file, id))) throw new Error('This is not the file of that moment');
    const document = await inflate(file.slice(HEADER));
    checkParts(document);
    Y.applyUpdate(doc, document);
    return doc;
  } catch (cause) {
    doc.destroy();
    throw new Error('This moment is damaged and cannot be shown', { cause });
  }
}

async function inflate(data: Blob): Promise<Uint8Array> {
  const reader = data.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_DOCUMENT_BYTES) {
      await reader.cancel();
      throw new Error('This unpacks to more than a board can hold');
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

/** An update begins with how many authors it has, and how many parts are from the first. */
function checkParts(document: Uint8Array): void {
  const reader = decoding.createDecoder(document);
  const writers = decoding.readVarUint(reader);
  if (writers === 0) return;
  const parts = decoding.readVarUint(reader);
  if (writers > 1 || parts > MAX_PARTS || decoding.readVarUint(reader) !== WRITER) {
    throw new Error('This was not written by Fire Moss');
  }
}
