/** Which effects someone wants on their own screen, and which occasion it is today. */
import { MediaQuery } from 'svelte/reactivity';
import { isRecord } from '../decode';
import { celebrationOn, occasionOn, type Occasion } from './occasion';

const KEY = 'fire-moss:effects';
/** How often to see whether a new day has begun. */
const DAY_CHECK_MS = 30_000;

interface Choices {
  /** Dress up on holidays. */
  holidays: boolean;
  /** Play short sounds. */
  sounds: boolean;
  /** Animate items that come and go. Null until someone chooses: then the system decides. */
  animations: boolean | null;
}

const DEFAULTS: Choices = { holidays: true, sounds: true, animations: null };

function stored(): Choices {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!isRecord(value)) return DEFAULTS;
    const { holidays, sounds, animations } = value;
    return {
      holidays: holidays !== false,
      sounds: sounds !== false,
      animations: typeof animations === 'boolean' ? animations : null,
    };
  } catch (error) {
    console.warn('The choices about effects could not be read', error);
    return DEFAULTS;
  }
}

class Effects {
  #reduced = new MediaQuery('prefers-reduced-motion: reduce');
  #choices = $state.raw(stored());
  #today = $state.raw<Occasion | null>(null);
  #celebration = $state.raw<string | null>(null);

  constructor() {
    const look = () => {
      const now = new Date();
      this.#today = occasionOn(now);
      this.#celebration = celebrationOn(now);
    };
    look();
    setInterval(look, DAY_CHECK_MS);
    // Browsers may have paused the page overnight.
    document.addEventListener('visibilitychange', look);
  }

  /** What was chosen, to go back to when changes are not saved. */
  get chosen(): Choices {
    return this.#choices;
  }

  set chosen(choices: Choices) {
    this.#choices = choices;
    try {
      localStorage.setItem(KEY, JSON.stringify(choices));
    } catch (error) {
      console.warn('The choices about effects will not be remembered', error);
    }
  }

  get holidays(): boolean {
    return this.#choices.holidays;
  }

  set holidays(holidays: boolean) {
    this.chosen = { ...this.#choices, holidays };
  }

  get sounds(): boolean {
    return this.#choices.sounds;
  }

  set sounds(sounds: boolean) {
    this.chosen = { ...this.#choices, sounds };
  }

  get animations(): boolean {
    return this.#choices.animations ?? !this.#reduced.current;
  }

  set animations(animations: boolean) {
    this.chosen = { ...this.#choices, animations };
  }

  /** The occasion to dress up for by itself, or null. */
  get today(): Occasion | null {
    return this.holidays ? this.#today : null;
  }

  /** The holiday of this year that it is today, whether or not this person dresses up for it. */
  get celebration(): string | null {
    return this.#celebration;
  }
}

export const effects = new Effects();
