/** Whether backgrounds may move. Everyone decides this for themselves. */
import { MediaQuery } from 'svelte/reactivity';

const KEY = 'fire-moss:motion';

class Motion {
  #reduced = new MediaQuery('prefers-reduced-motion: reduce');
  /** Null until someone chooses: then the system decides. */
  #chosen = $state<boolean | null>(null);

  constructor() {
    try {
      const stored = localStorage.getItem(KEY);
      if (stored === 'moving' || stored === 'still') this.#chosen = stored === 'moving';
    } catch (error) {
      console.warn('The choice about motion could not be read', error);
    }
  }

  get allowed(): boolean {
    return this.#chosen ?? !this.#reduced.current;
  }

  set allowed(allowed: boolean) {
    this.chosen = allowed;
  }

  get chosen(): boolean | null {
    return this.#chosen;
  }

  set chosen(chosen: boolean | null) {
    this.#chosen = chosen;
    try {
      if (chosen === null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, chosen ? 'moving' : 'still');
    } catch (error) {
      console.warn('The choice about motion will not be remembered', error);
    }
  }
}

export const motion = new Motion();
