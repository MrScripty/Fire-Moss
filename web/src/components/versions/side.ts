import type { Version } from '../../lib/versions/versions';

/** One of the versions being looked at. */
export interface Side {
  version: Version;
  /** Its place among all versions, counted from 1. */
  number: number;
  letter: 'A' | 'B';
}

export function sideName({ letter, number }: Side, compared: boolean): string {
  return compared ? `${letter}: version ${number}` : `Version ${number}`;
}
