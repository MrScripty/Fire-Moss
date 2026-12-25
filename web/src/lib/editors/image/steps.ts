/** Everything that was done since the editor opened, one entry for each step. */
export interface Steps<T> {
  readonly past: readonly T[];
  readonly now: T;
  readonly future: readonly T[];
  /** What is being changed at the moment, such as a slider that is held. */
  readonly during: string | null;
}

export function startWith<T>(now: T): Steps<T> {
  return { past: [], now, future: [], during: null };
}

/** Changes with the same name in `during` are one step, until `settled`. */
export function changed<T>(steps: Steps<T>, now: T, during: string | null = null): Steps<T> {
  if (now === steps.now) return steps;
  const same = during !== null && during === steps.during;
  return { past: same ? steps.past : [...steps.past, steps.now], now, future: [], during };
}

export function settled<T>(steps: Steps<T>): Steps<T> {
  return steps.during === null ? steps : { ...steps, during: null };
}

export function undone<T>({ past, now, future }: Steps<T>): Steps<T> {
  const before = past.at(-1);
  if (before === undefined) return { past, now, future, during: null };
  return { past: past.slice(0, -1), now: before, future: [now, ...future], during: null };
}

export function redone<T>({ past, now, future }: Steps<T>): Steps<T> {
  const [next, ...rest] = future;
  if (next === undefined) return { past, now, future, during: null };
  return { past: [...past, now], now: next, future: rest, during: null };
}
