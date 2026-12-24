/** Small things remembered in this browser: your name and your boards. */
import { finite, isRecord, text } from './decode';

export interface Profile {
  name: string;
  color: string;
}

export interface RecentBoard {
  /** Local id derived from the room secret. */
  room: string;
  /** The secret itself; anyone who reads it can join. */
  invite: string;
  title: string;
  /** Whether the invite only lets us look. */
  lookOnly: boolean;
  openedAt: number;
}

const PROFILE = 'fire-moss:profile';
const BOARDS = 'fire-moss:boards';
const MAX_BOARDS = 30;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export function loadProfile(): Profile | null {
  const value = read(PROFILE);
  if (!isRecord(value)) return null;
  const name = text(value.name, 40);
  const color = text(value.color, 7);
  return name && color ? { name, color } : null;
}

export function saveProfile(profile: Profile): void {
  localStorage.setItem(PROFILE, JSON.stringify(profile));
}

export function recentBoards(): RecentBoard[] {
  const value = read(BOARDS);
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): RecentBoard[] => {
    if (!isRecord(entry)) return [];
    const room = text(entry.room, 64);
    const invite = text(entry.invite, 2000);
    const title = text(entry.title, 200);
    const openedAt = finite(entry.openedAt, 0, 1e15);
    if (!room || !invite || title === null || openedAt === null) return [];
    return [{ room, invite, title, lookOnly: entry.lookOnly === true, openedAt }];
  });
}

export function rememberBoard(board: RecentBoard): void {
  const others = recentBoards().filter(({ room }) => room !== board.room);
  localStorage.setItem(BOARDS, JSON.stringify([board, ...others].slice(0, MAX_BOARDS)));
}

/** Puts a board that has a new link in the place of its old entry. */
export function replaceBoard(from: string, board: RecentBoard): void {
  const others = recentBoards().filter(({ room }) => room !== board.room && room !== from);
  localStorage.setItem(BOARDS, JSON.stringify([board, ...others].slice(0, MAX_BOARDS)));
}

export function forgetBoard(room: string): void {
  const others = recentBoards().filter((board) => board.room !== room);
  localStorage.setItem(BOARDS, JSON.stringify(others));
}

/**
 * Boards that got a new link while we were on them. Noted at once, so that a
 * tab that closes in the middle of it, an old bookmark or the old link itself
 * still lead to the board.
 */
interface MovedBoard {
  /** Local ids of the old and the new room. */
  from: string;
  to: string;
  /** The new invite. */
  invite: string;
  /** Whether what was stored under the old id has been copied. */
  copied: boolean;
}

const MOVES = 'fire-moss:moves';
const MAX_MOVES = 200;

function moves(): MovedBoard[] {
  const value = read(MOVES);
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): MovedBoard[] => {
    if (!isRecord(entry)) return [];
    const from = text(entry.from, 64);
    const to = text(entry.to, 64);
    const invite = text(entry.invite, 2000);
    return from && to && invite ? [{ from, to, invite, copied: entry.copied === true }] : [];
  });
}

function saveMoves(list: MovedBoard[]): void {
  localStorage.setItem(MOVES, JSON.stringify(list.slice(-MAX_MOVES)));
}

export function noteMove(from: string, to: string, invite: string): void {
  // The newest is the last, and a room only ever moves to one other.
  const others = moves().filter((move) => move.from !== from);
  saveMoves([...others, { from, to, invite, copied: false }]);
}

export function finishMove(from: string): void {
  saveMoves(moves().map((move) => (move.from === from ? { ...move, copied: true } : move)));
}

/** The invite that a board has now, or null when its link was not replaced. */
export function currentInvite(room: string): string | null {
  const next = new Map(moves().map((move) => [move.from, move]));
  let invite: string | null = null;
  for (let move = next.get(room); move; move = next.get(move.to)) {
    invite = move.invite;
    // Each step is taken once, whatever is stored here.
    next.delete(move.from);
  }
  return invite;
}

/** All rooms that led here, whether or not they were copied. */
export function formerRooms(to: string): string[] {
  const list = moves();
  const found = new Set<string>([to]);
  // Grows while it is gone through.
  for (const room of found) {
    for (const move of list) if (move.to === room) found.add(move.from);
  }
  found.delete(to);
  return [...found];
}

/** Rooms that led here and whose stored data may not be here yet, oldest first. */
export function unfinishedMoves(to: string): string[] {
  const list = moves();
  const found: string[] = [];
  const visit = (room: string) => {
    for (const move of list) {
      if (move.to !== room || found.includes(move.from) || move.from === to) continue;
      if (!move.copied) {
        found.unshift(move.from);
        visit(move.from);
      }
    }
  };
  visit(to);
  return found;
}
