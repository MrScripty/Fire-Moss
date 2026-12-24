/**
 * Earlier versions of a file, kept with the item that shows it.
 *
 * The item's own fields always describe the version on show, as they did
 * before there were versions. Beside them the item has one field per version,
 * named `version:<id>`. Separate fields, rather than one list, mean that two
 * people who add a version at the same moment both keep theirs, also when they
 * are the first to do so.
 */
import type * as Y from 'yjs';
import {
  AUDIO_TYPES,
  FILE_LIKE_TYPES,
  IMAGE_TYPES,
  MAX_ASSET_BYTES,
  MODEL_FORMATS,
  VIDEO_TYPES,
  type FileLike,
  type FileLikeType,
  type ModelFormat,
} from '../board/items';
import { assetHash, finite, isRecord, oneOf, text } from '../decode';

/** What changes when an item gets another file. */
export interface FileFields {
  asset: string;
  name: string;
  bytes: number;
  /** For pictures, audio and video. */
  mime?: string;
  /** For 3D models. */
  format?: ModelFormat;
}

export interface Version extends FileFields {
  id: string;
  /** Who added it; empty when that is not known. */
  by: string;
  /** When, or 0 when that is not known. */
  at: number;
  remark: string;
  /** The version that this one brought back. */
  again: string | null;
}

export const MAX_REMARK = 200;
const PREFIX = 'version:';
/** Says which version the item's own fields describe. */
const SHOWN = 'version';
const MAX_NAME = 40;
/** A clock beyond the year 2100 is wrong, and would put its version last for ever. */
const MAX_TIME = 4_102_444_800_000;

/** All versions in order, ending with the one on show. There is always one. */
export function decodeVersions(item: FileLike, entry: Y.Map<unknown>): Version[] {
  const known = knownVersions(item.type, entry);
  const shown =
    known.find(({ id, asset }) => id === entry.get(SHOWN) && asset === item.asset) ??
    known.findLast(({ asset }) => asset === item.asset) ??
    // From before versions, or its entry is damaged.
    currentOnly(item, '', 0);
  // Of two added at the same moment, everyone sees the same one, but not
  // always the one with the later time.
  return [...known.filter((version) => version !== shown), shown];
}

function knownVersions(type: FileLikeType, entry: Y.Map<unknown>): Version[] {
  const known: Version[] = [];
  for (const [key, value] of entry) {
    if (!key.startsWith(PREFIX)) continue;
    const version = decodeVersion(type, key.slice(PREFIX.length), value);
    if (version) known.push(version);
  }
  return known.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/**
 * Undoing a version that was added at the same moment as someone else's can
 * leave the item without any file, as Yjs brings neither of the others back.
 * The latest version that is left then takes its place.
 */
export function repair(entry: Y.Map<unknown>): void {
  const type = oneOf(entry.get('type'), FILE_LIKE_TYPES);
  const latest = type && !entry.has('asset') && knownVersions(type, entry).at(-1);
  if (latest) show(entry, latest);
}

function show(entry: Y.Map<unknown>, version: Version): void {
  // All of them, also those that stay the same: when two people do this at
  // once, everything must come from the same one of them.
  for (const [key, value] of Object.entries(fieldsOf(version))) entry.set(key, value);
  entry.set(SHOWN, version.id);
}

function decodeVersion(type: FileLikeType, id: string, value: unknown): Version | null {
  if (!isRecord(value) || !text(id, 64)) return null;
  const asset = assetHash(value.asset);
  const name = text(value.name, 300);
  const bytes = finite(value.bytes, 0, MAX_ASSET_BYTES);
  if (!asset || name === null || bytes === null) return null;
  const how = decodeKind(type, value.mime, value.format);
  if (!how) return null;
  return {
    id,
    asset,
    name,
    bytes,
    ...how,
    by: text(value.by, MAX_NAME) ?? '',
    at: finite(value.at, 0, MAX_TIME) ?? 0,
    remark: text(value.remark, MAX_REMARK) ?? '',
    again: text(value.again, 64),
  };
}

/** How the file is shown, or null when an item of this type cannot show it. */
function decodeKind(
  type: FileLikeType,
  mime: unknown,
  format: unknown,
): Pick<FileFields, 'mime' | 'format'> | null {
  switch (type) {
    case 'file':
      return {};
    case 'model': {
      const known = oneOf(format, MODEL_FORMATS);
      return known && { format: known };
    }
    default: {
      const types = { image: IMAGE_TYPES, audio: AUDIO_TYPES, video: VIDEO_TYPES }[type];
      const known = oneOf<string>(mime, types);
      return known === null ? null : { mime: known };
    }
  }
}

/**
 * The version made of an item's own fields. It is named after its content, so
 * that everyone who stores it stores the same one.
 */
export function currentOnly(file: FileFields, by: string, at: number): Version {
  return {
    ...fieldsOf(file),
    id: file.asset,
    by: by.slice(0, MAX_NAME),
    at,
    remark: '',
    again: null,
  };
}

function fieldsOf({ asset, name, bytes, mime, format }: FileFields): FileFields {
  return { asset, name, bytes, ...(mime && { mime }), ...(format && { format }) };
}

export function storedVersions(versions: readonly Version[]): [key: string, value: unknown][] {
  return [...versions.map(stored), [SHOWN, versions.at(-1)?.id]];
}

function stored({ id, ...rest }: Version): [key: string, value: unknown] {
  return [PREFIX + id, rest];
}

export function isSameFile(a: FileFields, b: FileFields): boolean {
  return a.asset === b.asset;
}

/** Stores the version on show, unless that was done before. */
export function keepCurrent(entry: Y.Map<unknown>, item: FileLike): void {
  const [key, value] = stored(item.versions.at(-1)!);
  if (!entry.has(key)) entry.set(key, value);
}

export function putVersion(
  entry: Y.Map<unknown>,
  item: FileLike,
  file: FileFields,
  by: string,
  again: string | null,
): void {
  const id = crypto.randomUUID();
  // A clock that runs behind must not put this before the versions it follows.
  const latest = Math.max(...item.versions.map(({ at }) => at));
  const at = Math.min(MAX_TIME, Math.max(Date.now(), latest + 1));
  const version = { ...fieldsOf(file), id, by: by.slice(0, MAX_NAME), at, remark: '', again };
  entry.set(...stored(version));
  show(entry, version);
}

export function remark(
  entry: Y.Map<unknown>,
  item: FileLike,
  version: string,
  words: string,
): void {
  const found = item.versions.find(({ id }) => id === version);
  if (found) entry.set(...stored({ ...found, remark: words.trim().slice(0, MAX_REMARK) }));
}

/** `mix (version 2).wav`, so that saved versions can be told apart. */
export function versionFileName(name: string, number: number): string {
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  return `${stem} (version ${number})${extension}`;
}
