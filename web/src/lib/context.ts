import { createContext } from 'svelte';
import type { Comments } from './comments/comments.svelte';
import type { People } from './board/presence.svelte';
import type { Workspace } from './workspace.svelte';

/**
 * What the components that show items can rely on. They are used for the open
 * board and for looking at an earlier moment, where there is nobody else, no
 * connection, and nothing to comment on (see history/past.svelte.ts).
 */
export interface Surroundings extends Pick<
  Workspace,
  | 'activate'
  | 'areas'
  | 'assets'
  | 'board'
  | 'camera'
  | 'canEdit'
  | 'canOperate'
  | 'foundCell'
  | 'landing'
  | 'reveal'
  | 'save'
  | 'select'
  | 'tool'
> {
  readonly selection: ReadonlySet<string>;
  readonly active: string | null;
  readonly writing: string | null;
  readonly quiet: boolean;
  /** Null where versions cannot be opened, only counted. */
  readonly showVersions: ((id: string) => void) | null;
  readonly people: Pick<People, 'others' | 'set'>;
  readonly comments: ItemComments;
}

export type ItemComments = Pick<
  Comments,
  | 'describe'
  | 'memberOn'
  | 'rejoin'
  | 'isAbout'
  | 'momentFor'
  | 'playAlone'
  | 'viewFor'
  | 'turnAlone'
  | 'spotsOn'
  | 'cellFor'
  | 'hidden'
>;

export const [getSurroundings, setSurroundings] = createContext<Surroundings>();

/** The open board, available to every component inside it. */
export const getWorkspace = getSurroundings as () => Workspace;
export const setWorkspace: (workspace: Workspace) => void = setSurroundings;
