/**
 * What is seen of items that are gone. The page lets go of their elements, and
 * they go back to where they were as pictures: nothing in them runs, sounds,
 * takes input or is read out, and nothing finds them as items.
 */

/** An element that is about to go. */
export interface Remnant {
  element: HTMLElement;
  /** What it was drawn before. */
  next: Element | null;
  /** Text editors empty themselves when they close, so this is what they showed. */
  written: (readonly [place: Element, copy: Node])[];
  /** How long its trim has been moving, in milliseconds. */
  trimSince: number;
}

/** The type of the item stays, as its trim depends on that. */
const SAID = ['data-item', 'role', 'aria-label', 'tabindex'];

export class Pictures {
  #stage: HTMLElement;
  /** By the id that the item had. */
  #shown = new Map<string, HTMLElement[]>();

  constructor(stage: HTMLElement) {
    this.#stage = stage;
  }

  /** Finds the elements of items while they are still on the page. */
  find(ids: ReadonlySet<string>): Map<string, Remnant[]> {
    const found = new Map<string, Remnant[]>();
    if (ids.size === 0) return found;
    for (const element of this.#stage.querySelectorAll<HTMLElement>('[data-item]')) {
      const id = element.dataset.item!;
      if (!ids.has(id)) continue;
      let next = element.nextElementSibling;
      while (next instanceof HTMLElement && ids.has(next.dataset.item ?? '')) {
        next = next.nextElementSibling;
      }
      const written = [...element.querySelectorAll('.cm-editor')].map(
        (editor) => [editor.parentElement!, editor.cloneNode(true)] as const,
      );
      found.set(id, [
        ...(found.get(id) ?? []),
        { element, next, written, trimSince: trimSince(element) },
      ]);
    }
    return found;
  }

  /** Puts back what the page let go of, and returns it. */
  keep(id: string, remnants: Remnant[] = []): HTMLElement[] {
    const kept = remnants
      // It came back before the page changed, or the board is closing.
      .filter(({ element, next }) => !element.isConnected && next?.isConnected)
      .map(({ element, next, written, trimSince }) => {
        for (const [place, copy] of written) place.append(copy);
        for (const media of element.querySelectorAll<HTMLMediaElement>('audio, video')) {
          media.pause();
        }
        for (const name of SAID) element.removeAttribute(name);
        element.setAttribute('aria-hidden', 'true');
        element.inert = true;
        // Movements start over in an element that is put back.
        if (trimSince > 0) element.style.setProperty('--trim-since', `${-trimSince}ms`);
        next!.before(element);
        return element;
      });
    if (kept.length > 0) this.#shown.set(id, [...(this.#shown.get(id) ?? []), ...kept]);
    return kept;
  }

  remove(id: string, element: HTMLElement): void {
    element.remove();
    const left = (this.#shown.get(id) ?? []).filter((other) => other !== element);
    if (left.length > 0) this.#shown.set(id, left);
    else this.#shown.delete(id);
  }

  removeAll(ids: Iterable<string> = [...this.#shown.keys()]): void {
    for (const id of ids) {
      for (const element of this.#shown.get(id) ?? []) element.remove();
      this.#shown.delete(id);
    }
  }
}

function trimSince(element: HTMLElement): number {
  if (!element.closest('[data-trim][data-lively]')) return 0;
  const moving = element
    .getAnimations({ subtree: true })
    .find(({ effect }) => effect instanceof KeyframeEffect && effect.pseudoElement === '::after');
  return Number(moving?.currentTime ?? 0);
}
