/**
 * Lending AI models to the board, and using those of others.
 *
 * Offering is never remembered: it is off until the person turns it on, for
 * this board and for as long as this page is open.
 */
import { untrack } from 'svelte';
import { carryOut, WORKS, type Order } from '../pumas/orders';
import { aborted } from '../pumas/pumas.svelte';
import type { Workspace } from '../workspace.svelte';
import { Asker } from './asker';
import type { Lender } from './choices';
import { Host, type Job } from './host';
import { MAX_OFFERED, publicName, type OfferedModel, type WorkMessage } from './messages';

/** Work that someone else's computer is doing for this person. */
export interface Asking {
  name: string;
  /** null until there is an answer, and 0 once it has begun. */
  place: number | null;
  /** Whether the result is on its way. */
  fetching: boolean;
}

const RESULT_TYPES = { image: 'image/png', speech: 'audio/wav' } as const;

export class Offers {
  #workspace: Workspace;
  #host: Host;
  #asker: Asker;
  #stopped: AbortController | null = null;
  /** Whose offer has been pointed out. */
  #announced = new Set<string>();
  #stop: (() => void)[];

  /** Whether others can use the models on this computer. */
  on = $state(false);
  /** Names of models. null means all of them, as long as nobody decided. */
  #ticked = $state.raw<ReadonlySet<string> | null>(null);
  jobs = $state.raw<readonly { job: Job; running: boolean }[]>([]);
  /** Why the last job for someone else failed. */
  failure = $state('');
  asking = $state<Asking | null>(null);

  /** What could be offered, by the name that others see. */
  readonly #mine = $derived.by(() => {
    const able = this.#workspace.pumas.models.filter(({ does }) => does?.length !== 0);
    return new Map(able.map((model) => [publicName(model.id), model]));
  });
  readonly names = $derived([...this.#mine.keys()]);
  readonly offered: readonly OfferedModel[] = $derived.by(() => {
    if (!this.on || !this.#workspace.pumas.connected) return [];
    return [...this.#mine]
      .filter(([name]) => this.isTicked(name))
      .slice(0, MAX_OFFERED)
      .map(([name, { does }]) => ({ name, does: does ?? [...WORKS] }));
  });
  /** Everyone else whose models can be used. */
  readonly lenders: readonly Lender[] = $derived.by(() =>
    [...this.#workspace.people.others].flatMap(([peer, { user, offering }]) =>
      offering?.length ? [{ peer, name: user.name, models: offering }] : [],
    ),
  );

  constructor(workspace: Workspace) {
    this.#workspace = workspace;
    const { assets, people, pumas, session } = workspace;
    const send = (message: WorkMessage, peer: string) => session.sendControl(message, peer);
    this.#asker = new Asker(send, (place) => {
      if (this.asking) this.asking.place = place;
    });
    this.#host = new Host({
      send,
      guest: (peer) =>
        session.isEditor(peer) ? (people.others.get(peer)?.user.name ?? null) : null,
      offered: () => this.offered,
      busy: () => pumas.working !== null,
      run: (job, onText, signal) => {
        const { id } = this.#mine.get(job.model)!;
        return pumas.lend((address) => carryOut(address, id, job.order, onText, signal));
      },
      store: (file) => assets.add(file),
      changed: () => {
        this.jobs = this.#host.jobs.map((job) => ({ job, running: this.#host.isRunning(job) }));
      },
      failed: ({ name }, reason) => (this.failure = `What ${name} asked for failed: ${reason}`),
    });

    const forget = (peer: string) => {
      this.#host.leave(peer);
      this.#asker.gone(peer);
    };
    // Closing the page would leave others waiting until the connection times out.
    const leave = () => {
      this.stop();
      this.cancel();
    };
    window.addEventListener('pagehide', leave);
    this.#stop = [
      session.on('peer-down', forget),
      // Also a connection that took the place of another. What was under way is lost.
      session.on('peer-up', forget),
      session.on('message', (peer, message) => {
        if (message.kind !== 'control') return;
        const { control } = message;
        switch (control.t) {
          case 'work-ask':
          case 'work-stop':
            this.#host.receive(peer, control);
            break;
          case 'work-place':
          case 'work-text':
          case 'work-done':
          case 'work-ended':
            this.#asker.receive(peer, control);
        }
      }),
      leave,
      () => window.removeEventListener('pagehide', leave),
      this.#follow(),
    ];
  }

  /** Reacts to what happens to Pumas and to what others offer. */
  #follow(): () => void {
    const { canEdit, people, pumas } = this.#workspace;
    return $effect.root(() => {
      $effect(() => {
        if (this.on && !pumas.connected) this.stop();
      });
      $effect(() => {
        people.set('offering', [...this.offered]);
        untrack(() => this.#host.recheck('not-offered'));
      });
      $effect(() => {
        if (pumas.working === null) untrack(() => this.#host.next());
      });
      $effect(() => {
        for (const { peer, name } of canEdit ? this.lenders : []) {
          if (this.#announced.has(peer)) continue;
          this.#announced.add(peer);
          untrack(() =>
            this.#workspace.notify(
              `${name} lets you use the AI models on their computer. Choose Generate to try them.`,
            ),
          );
        }
      });
    });
  }

  // Lending

  isTicked(name: string): boolean {
    return this.#ticked?.has(name) ?? true;
  }

  tick(name: string, ticked: boolean): void {
    const names = new Set(this.names.filter((each) => this.isTicked(each)));
    if (ticked) names.add(name);
    else names.delete(name);
    this.#ticked = names;
  }

  start(): void {
    if (!this.#workspace.mayEdit()) return;
    // A model that is loaded later was not agreed to.
    this.#ticked = new Set(this.names.filter((name) => this.isTicked(name)));
    this.failure = '';
    this.on = true;
  }

  /** Ends the offer and everything that is being done for others. */
  stop(): void {
    this.on = false;
    this.#host.recheck('withdrawn');
  }

  end(job: Job): void {
    this.#host.end(job, 'stopped');
  }

  // Using

  /** Has someone else's model make something. Resolves to null when it was stopped, or for text. */
  async ask(
    lender: { peer: string; name: string },
    model: string,
    order: Order,
    onText: (piece: string) => void,
  ): Promise<Blob | null> {
    if (this.asking) throw new Error('Wait until the last request is done');
    const { signal } = (this.#stopped = new AbortController());
    this.asking = { name: lender.name, place: null, fetching: false };
    try {
      const asset = await this.#asker.ask(lender, model, order, onText);
      if (!asset || order.work === 'text' || signal.aborted) return null;
      this.asking.fetching = true;
      const loading = this.#workspace.assets.load(asset, 'the result');
      const file = await Promise.race([loading, aborted(signal)]).catch((error: unknown) => {
        if (signal.aborted) return null;
        console.warn('Could not fetch what was made', error);
        throw new Error(`What ${lender.name}’s computer made could not be fetched. Try again.`);
      });
      return file && new Blob([file], { type: RESULT_TYPES[order.work] });
    } finally {
      this.asking = null;
      this.#stopped = null;
    }
  }

  /** Stops waiting for what someone else's computer is doing. */
  cancel(): void {
    this.#stopped?.abort();
    this.#asker.stop();
  }

  close(): void {
    for (const stop of this.#stop.splice(0)) stop();
  }
}
