type Handler<Args extends unknown[]> = (...args: Args) => void;

/** A minimal typed event source. `on` returns its own unsubscribe function. */
export class Emitter<Events extends Record<string, unknown[]>> {
  #handlers: { [K in keyof Events]?: Set<Handler<Events[K]>> } = {};

  on<K extends keyof Events>(event: K, handler: Handler<Events[K]>): () => void {
    const handlers = (this.#handlers[event] ??= new Set());
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  emit<K extends keyof Events>(event: K, ...args: Events[K]): void {
    for (const handler of [...(this.#handlers[event] ?? [])]) handler(...args);
  }
}
