/**
 * Walking through the areas of the board.
 *
 * What is presented is told to others through presence. They fit it into their
 * own window, whatever its size, instead of copying the presenter's camera.
 */
import type { AreaItem } from '../board/items';
import type { People, Presenting as Shown } from '../board/presence.svelte';
import type { Rect } from '../canvas/geometry';

/** The parts of the open board that this needs. */
interface Host {
  readonly areas: AreaItem[];
  readonly people: People;
  readonly session: { readonly id: string };
  following: string | null;
  tool: string;
  select(ids: Iterable<string>): void;
}

export class Presenting {
  readonly #host: Host;
  /** The area that is being shown, or null when we are not presenting. */
  #area = $state<string | null>(null);
  /** Its place in the order, for when someone deletes it. */
  #place = 0;
  /** Whether people here are asked to follow. */
  inviting = $state(false);
  /** Whether our pointer is shown as a dot. */
  laser = $state(false);
  /** What we look at when it is not the whole area. */
  closeUp = $state.raw<Rect | null>(null);

  readonly area = $derived.by(() => this.#host.areas.find(({ id }) => id === this.#area) ?? null);
  readonly place = $derived.by(() => this.#host.areas.findIndex(({ id }) => id === this.#area));

  constructor(host: Host) {
    this.#host = host;
  }

  get active(): boolean {
    return this.#area !== null;
  }

  /** The names of those who are looking where we look. */
  get followers(): string[] {
    const { people, session } = this.#host;
    return [...people.others.values()]
      .filter(({ following }) => following === session.id)
      .map(({ user }) => user.name);
  }

  start(area: string, inviting: boolean): void {
    this.#host.following = null;
    this.#host.select([]);
    this.#host.tool = 'select';
    this.inviting = inviting;
    this.laser = false;
    this.show(area);
  }

  show(area: string): void {
    this.#area = area;
    this.closeUp = null;
    this.#place = this.#host.areas.findIndex(({ id }) => id === area);
  }

  /** Forward or back. Stays at the first and the last. */
  go(by: number): void {
    const { areas } = this.#host;
    const next = areas[Math.min(areas.length - 1, Math.max(0, this.place + by))];
    if (next) this.show(next.id);
  }

  /** Someone deleted the area on show. Returns whether there is another one. */
  goOn(): boolean {
    const { areas } = this.#host;
    const next = areas[Math.min(this.#place, areas.length - 1)];
    if (next) this.show(next.id);
    else this.stop();
    return next !== undefined;
  }

  stop(): void {
    this.#area = null;
    this.closeUp = null;
  }

  /** What others are told. */
  get shown(): Shown | null {
    if (this.#area === null) return null;
    const { closeUp, inviting, laser } = this;
    return { area: this.#area, closeUp, inviting, laser };
  }
}
