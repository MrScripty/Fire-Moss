/**
 * An arrangement: the tracks and clips that a sound on the board is made of.
 *
 * It is kept in the entry of the audio item, in one field per track and per
 * clip, named `track:<id>` and `clip:<id>`, as the versions of a file are.
 * Something that holds all of them would have to be made by the first person
 * who edits, and when two people are the first at once, one of them would lose
 * everything.
 *
 * For the same reason nothing is stored for the sound that an arrangement
 * starts with. It is there by itself, on a track of its own, until someone
 * changes the one or the other. Only which sound that was is noted, in the
 * field `arrangement`.
 *
 * All times are whole samples at 48 kHz, so that the two halves of a cut meet
 * exactly, whatever is done to them.
 */
import * as Y from 'yjs';
import { AUDIO_TYPES, MAX_ASSET_BYTES, VIDEO_TYPES } from '../../board/items';
import { assetHash, finite, isRecord, oneOf, text } from '../../decode';

export const RATE = 48_000;

/** A file that clips are cut from. It is never changed. */
export interface Sound {
  asset: string;
  name: string;
  /** Empty when it is not known. */
  mime: string;
  bytes: number;
  length: number;
}

/** Which part of a sound is heard, and when. Always changed as a whole. */
export interface Place {
  track: string;
  at: number;
  /** Where in the sound the clip begins. */
  from: number;
  length: number;
}

export interface Clip extends Place {
  id: string;
  sound: Sound;
  /** In dB. */
  level: number;
  fadeIn: number;
  fadeOut: number;
}

export interface Track {
  id: string;
  name: string;
  /** In dB. */
  level: number;
  mute: boolean;
  solo: boolean;
  order: number;
}

export interface Arrangement {
  /** From top to bottom. */
  tracks: Track[];
  /** By when they start. Of two clips on one track, the later one covers the other. */
  clips: Clip[];
}

/** What to write. Null deletes. */
export interface Change {
  clips?: ReadonlyMap<string, Clip | null>;
  tracks?: ReadonlyMap<string, Track | null>;
}

/** At this level and below, nothing is heard. */
export const SILENT = -60;
export const MAX_LEVEL = 12;
/** Ten milliseconds. */
export const MIN_LENGTH = RATE / 100;
export const MAX_LENGTH = RATE * 60 * 60 * 4;
export const MAX_CLIPS = 1000;
export const MAX_TRACKS = 40;
export const MAX_TRACK_NAME = 60;

const BASE = 'arrangement';
const CLIP = 'clip:';
const TRACK = 'track:';
const SAVED = 'arrangement-saved';
const MAX_RESULTS = 50;
/** The id of the track and the clip that are there without being stored. */
export const FIRST = 'first';

/** What there is before anyone changed anything. */
export function untouched(sound: Sound): Arrangement {
  return { tracks: [firstTrack(sound)], clips: [firstClip(sound)] };
}

function firstTrack({ name }: Sound): Track {
  return { id: FIRST, name: stem(name), level: 0, mute: false, solo: false, order: 0 };
}

function firstClip(sound: Sound): Clip {
  const place = { track: FIRST, at: 0, from: 0, length: sound.length };
  return { id: FIRST, sound, ...place, level: 0, fadeIn: 0, fadeOut: 0 };
}

/** `Voice take 2` for `Voice take 2.wav`. */
export function stem(name: string): string {
  return (name.replace(/\.[^.]{1,5}$/, '') || name).slice(0, MAX_TRACK_NAME);
}

/** Null while nobody has changed anything. What is damaged is left out. */
export function decodeArrangement(entry: Y.Map<unknown>): Arrangement | null {
  const base = decodeSound(entry.get(BASE));
  if (!base) return null;
  if (!isTouched(entry)) {
    // When everything is undone after a mix was saved, the item plays that mix,
    // and what it was made from is still the sound at the beginning.
    const asset = entry.get('asset');
    const isMix = decodeSaved(entry).results.some((result) => result === asset);
    return isMix ? untouched(base) : null;
  }

  const clips = new Map<string, Clip>();
  const tracks = new Map<string, Track>();
  if (!entry.has(CLIP + FIRST)) clips.set(FIRST, firstClip(base));
  if (!entry.has(TRACK + FIRST)) tracks.set(FIRST, firstTrack(base));
  // In a fixed order, so that everyone leaves out the same ones when there are too many.
  for (const key of [...entry.keys()].sort()) {
    const value = entry.get(key);
    if (!(value instanceof Y.Map)) continue;
    if (key.startsWith(CLIP) && clips.size < MAX_CLIPS) {
      const clip = decodeClip(key.slice(CLIP.length), value);
      if (clip) clips.set(clip.id, clip);
    } else if (key.startsWith(TRACK) && tracks.size < MAX_TRACKS) {
      const track = decodeTrack(key.slice(TRACK.length), value);
      if (track) tracks.set(track.id, track);
    }
  }
  // Someone may put a clip on a track while someone else deletes that track.
  // It is there again then, as nobody meant to delete the new clip.
  for (const { track: id } of clips.values()) {
    if (!tracks.has(id)) tracks.set(id, { ...firstTrack(base), id, name: '', order: 1e6 });
  }
  return {
    tracks: [...tracks.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1)),
    clips: [...clips.values()].sort(byStart),
  };
}

export function byStart(a: Clip, b: Clip): number {
  return a.at - b.at || (a.id < b.id ? -1 : 1);
}

function isTouched(entry: Y.Map<unknown>): boolean {
  for (const key of entry.keys()) if (key.startsWith(CLIP) || key.startsWith(TRACK)) return true;
  return false;
}

function decodeSound(value: unknown): Sound | null {
  if (!isRecord(value)) return null;
  const asset = assetHash(value.asset);
  const name = text(value.name, 300);
  const bytes = finite(value.bytes, 0, MAX_ASSET_BYTES);
  const length = samples(value.length, 1);
  if (!asset || name === null || bytes === null || length === null) return null;
  const mime = oneOf<string>(value.mime, [...AUDIO_TYPES, ...VIDEO_TYPES]) ?? '';
  return { asset, name, mime, bytes, length };
}

function samples(value: unknown, min = 0, max = MAX_LENGTH): number | null {
  const number = finite(value, min, max);
  return number !== null && Number.isInteger(number) ? number : null;
}

function decodeClip(id: string, value: Y.Map<unknown>): Clip | null {
  const sound = decodeSound(value.get('sound'));
  const place = value.get('place');
  if (!text(id, 64) || !sound || !isRecord(place)) return null;
  const track = text(place.track, 64);
  const at = samples(place.at);
  const from = samples(place.from, 0, sound.length - 1);
  const length = samples(place.length, 1);
  if (!track || at === null || from === null || length === null) return null;
  if (from + length > sound.length) return null;
  const fadeIn = samples(value.get('fadeIn'), 0, length) ?? 0;
  return {
    ...{ id, sound, track, at, from, length, fadeIn },
    level: finite(value.get('level'), SILENT, MAX_LEVEL) ?? 0,
    // Two people can lengthen one fade each.
    fadeOut: Math.min(samples(value.get('fadeOut'), 0, length) ?? 0, length - fadeIn),
  };
}

function decodeTrack(id: string, value: Y.Map<unknown>): Track | null {
  if (!text(id, 64)) return null;
  return {
    id,
    name: text(value.get('name'), MAX_TRACK_NAME) ?? '',
    level: finite(value.get('level'), SILENT, MAX_LEVEL) ?? 0,
    mute: value.get('mute') === true,
    solo: value.get('solo') === true,
    order: finite(value.get('order')) ?? 0,
  };
}

/**
 * Notes what the arrangement starts with, before the first change to it. Not to
 * be undone with that change: someone else may have made another one by then.
 */
export function noteBase(entry: Y.Map<unknown>, sound: Sound): void {
  if (!isTouched(entry)) entry.set(BASE, { ...sound });
}

/** Writes only what differs, so that people can change different things about one clip. */
export function writeChange(entry: Y.Map<unknown>, { clips, tracks }: Change): void {
  for (const [id, clip] of clips ?? []) write(entry, CLIP, id, clip && clipFields(clip));
  for (const [id, track] of tracks ?? []) write(entry, TRACK, id, track && trackFields(track));
}

function clipFields({ sound, track, at, from, length, level, fadeIn, fadeOut }: Clip) {
  return { sound: { ...sound }, place: { track, at, from, length }, level, fadeIn, fadeOut };
}

function trackFields({ id: _, ...fields }: Track) {
  return fields;
}

function write(
  entry: Y.Map<unknown>,
  prefix: string,
  id: string,
  fields: Record<string, unknown> | null,
): void {
  const key = prefix + id;
  if (!fields) {
    // Those that are there by themselves need a mark that says that they are gone.
    if (id === FIRST) entry.set(key, null);
    else entry.delete(key);
    return;
  }
  const known = entry.get(key);
  if (!(known instanceof Y.Map)) {
    entry.set(key, new Y.Map(Object.entries(fields)));
    return;
  }
  for (const [name, value] of Object.entries(fields)) {
    if (!isSame(known.get(name), value)) known.set(name, value);
  }
}

function isSame(a: unknown, b: unknown): boolean {
  if (!isRecord(a) || !isRecord(b)) return a === b;
  return Object.keys(b).every((key) => a[key] === b[key]);
}

/** Leaves only this sound, as if it had just been put on the board. */
export function startOver(entry: Y.Map<unknown>, sound: Sound): void {
  for (const key of [...entry.keys()]) {
    if (key.startsWith(CLIP) || key.startsWith(TRACK)) entry.delete(key);
  }
  entry.delete(SAVED);
  entry.set(BASE, { ...sound });
}

/** Stores a whole arrangement with an item that has none. */
export function storeArrangement(
  entry: Y.Map<unknown>,
  arrangement: Arrangement,
  base: Sound,
  result: string | null,
): void {
  const { clips, tracks } = arrangement;
  entry.set(BASE, { ...base });
  writeChange(entry, {
    clips: new Map([[FIRST, null], ...clips.map((clip) => [clip.id, clip] as const)]),
    tracks: new Map([[FIRST, null], ...tracks.map((track) => [track.id, track] as const)]),
  });
  if (result) noteSaved(entry, result, arrangement);
}

/** Everything about an arrangement, for a copy of its item. */
export function copyArrangement(from: Y.Map<unknown>, to: Y.Map<unknown>): void {
  for (const [key, value] of from) {
    if (key === BASE || key === SAVED) to.set(key, value);
    else if (key.startsWith(CLIP) || key.startsWith(TRACK)) {
      to.set(key, value instanceof Y.Map ? new Y.Map([...value.entries()]) : value);
    }
  }
}

/** Whether the file that the item shows was made from the arrangement as it is now. */
export type SaveState = 'saved' | 'changed';

/** Null when there is nothing to save. */
export function saveState(entry: Y.Map<unknown>): SaveState | null {
  const arrangement = decodeArrangement(entry);
  if (!arrangement) return null;
  const { state, results } = decodeSaved(entry);
  const isShown = results.length > 0 && results.at(-1) === entry.get('asset');
  return isShown && state === contentsOf(arrangement) ? 'saved' : 'changed';
}

/**
 * Whether the item shows a file that is neither what the arrangement started
 * with nor made from it: someone put another one there.
 */
export function isReplaced(entry: Y.Map<unknown>): boolean {
  const base = decodeSound(entry.get(BASE));
  const asset = assetHash(entry.get('asset'));
  if (!base || !asset || !isTouched(entry)) return false;
  return base.asset !== asset && !decodeSaved(entry).results.includes(asset);
}

/** Notes that this file was made from this arrangement. */
export function noteSaved(entry: Y.Map<unknown>, result: string, from: Arrangement): void {
  const earlier = decodeSaved(entry).results.filter((one) => one !== result);
  const results = [...earlier, result].slice(-MAX_RESULTS);
  entry.set(SAVED, { state: contentsOf(from), results });
}

/** The files that were made from the arrangement, and what it was like the last time. */
function decodeSaved(entry: Y.Map<unknown>): { state: string; results: string[] } {
  const value = entry.get(SAVED);
  if (!isRecord(value) || !Array.isArray(value.results)) return { state: '', results: [] };
  const results = value.results.slice(-MAX_RESULTS).filter((one) => assetHash(one) !== null);
  return { state: text(value.state, 64) ?? '', results };
}

/** Differs when something else would be heard, and says nothing beyond that. */
function contentsOf({ tracks, clips }: Arrangement): string {
  const levels = new Map(heardTracks(tracks).map(({ id, level }) => [id, level]));
  const heard = clips
    .filter((clip) => levels.has(clip.track))
    .map(({ sound, track, at, from, length, level, fadeIn, fadeOut }) =>
      [sound.asset, track, levels.get(track), at, from, length, level, fadeIn, fadeOut].join(),
    );
  return shortHash(heard.join(';'));
}

/** All that are not muted, or only those that play solo. */
export function heardTracks(tracks: readonly Track[]): Track[] {
  const solo = tracks.some((track) => track.solo && !track.mute);
  return tracks.filter((track) => !track.mute && (!solo || track.solo));
}

/** Two rounds of FNV-1a. Only tells whether something changed. */
function shortHash(text: string): string {
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b);
  }
  return [a, b].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

/** What the sounds are called, by hash: also the one it started with, which undo can bring back. */
export function soundsIn(entry: Y.Map<unknown>): Map<string, string> {
  const arrangement = decodeArrangement(entry);
  if (!arrangement) return new Map();
  const base = decodeSound(entry.get(BASE))!;
  const sounds = [base, ...arrangement.clips.map(({ sound }) => sound)];
  return new Map(sounds.map(({ asset, name }) => [asset, name]));
}

/** Where the last clip ends. */
export function endOf(clips: Iterable<Pick<Clip, 'at' | 'length'>>): number {
  let end = 0;
  for (const { at, length } of clips) end = Math.max(end, at + length);
  return end;
}
