import { createContext } from 'svelte';
import type { Workspace } from './workspace.svelte';

/** The open board, available to every component inside it. */
export const [getWorkspace, setWorkspace] = createContext<Workspace>();
