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
    return [{ room, invite, title, openedAt }];
  });
}

export function rememberBoard(board: RecentBoard): void {
  const others = recentBoards().filter(({ room }) => room !== board.room);
  localStorage.setItem(BOARDS, JSON.stringify([board, ...others].slice(0, MAX_BOARDS)));
}

export function forgetBoard(room: string): void {
  const others = recentBoards().filter((board) => board.room !== room);
  localStorage.setItem(BOARDS, JSON.stringify(others));
}
