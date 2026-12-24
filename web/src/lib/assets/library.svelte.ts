/** Finds the files that items on the board refer to, wherever they are. */
import { SvelteMap } from 'svelte/reactivity';
import { hashAsset } from '../../generated/net/fire_moss_net';
import { MAX_ASSET_BYTES } from '../board/items';
import type { Links } from '../net/links';
import type { Session } from '../net/session';
import type { AssetDb } from './db';

export type AssetState =
  | { status: 'loading'; received: number }
  | { status: 'ready'; blob: Blob }
  /** Nobody who is online has it. Retried when someone joins. */
  | { status: 'missing' };

const MAX_DOWNLOADS = 3;
const RETRY_MS = 8_000;
/** Time for others to get a file ready that they were asked for. */
const PREPARE_MS = 1_500;

export class AssetLibrary {
  readonly states = new SvelteMap<string, AssetState>();
  #db: AssetDb;
  #session: Session;
  #links: Links;
  #urls = new Map<string, string>();
  #waiting: string[] = [];
  /** Called when any download ends, however it went. */
  #settled: (() => void)[] = [];
  #active = 0;
  #closed = false;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #stop: (() => void)[];

  constructor(db: AssetDb, session: Session, links: Links) {
    this.#db = db;
    this.#session = session;
    this.#links = links;
    this.#stop = [
      session.on('peer-up', () => this.#retryMissing()),
      session.on('message', (_, message) => {
        if (message.kind === 'control' && message.control.t === 'asset-wanted') {
          void this.#offer(message.control.hash);
        }
      }),
    ];
  }

  /**
   * Gets a saved file ready for those who can only be reached through a relay.
   * iroh sends what it holds in memory, which earlier versions are not in.
   */
  async #offer(hash: string): Promise<void> {
    if (this.states.get(hash)?.status === 'ready') return;
    try {
      const saved = await this.#db.get(hash);
      if (saved && !this.#closed) {
        await this.#session.addAsset(new Uint8Array(await saved.arrayBuffer()));
      }
    } catch (error) {
      if (!this.#closed) console.warn(`Could not offer file ${hash.slice(0, 8)}`, error);
    }
  }

  /** Stores a local file and offers it to the room. Returns its hash. */
  async add(file: Blob): Promise<string> {
    if (file.size > MAX_ASSET_BYTES) throw new Error('Files can be up to 100 MB');
    const data = new Uint8Array(await file.arrayBuffer());
    const hash = await this.#session.addAsset(data);
    // Must be durable before anyone sees an item that refers to it.
    await this.#db.put(hash, new Blob([data]));
    this.states.set(hash, { status: 'ready', blob: new Blob([data]) });
    return hash;
  }

  /** Waits for an asset. Rejects when nobody who is here has it. */
  async load(hash: string, name: string): Promise<Blob> {
    this.want(hash);
    if (this.states.get(hash)?.status === 'missing') this.#retryMissing();
    for (;;) {
      const state = this.states.get(hash);
      if (state?.status === 'ready') return state.blob;
      if (state?.status !== 'loading' || this.#closed) {
        throw new Error(`Nobody here has ${name} yet. Try again when someone who does joins.`);
      }
      await new Promise<void>((resolve) => this.#settled.push(resolve));
    }
  }

  /** For a backup: like `load`, without keeping what is on this computer in memory. */
  async saved(hash: string, name: string): Promise<Blob> {
    return (await this.here(hash)) ?? this.load(hash, name);
  }

  /** A file that is saved in this browser. */
  here(hash: string): Promise<Blob | null> {
    return this.#db.get(hash);
  }

  /** Starts loading an asset unless that already happened. */
  want(hash: string): void {
    if (this.states.has(hash)) return;
    this.states.set(hash, { status: 'loading', received: 0 });
    this.#waiting.push(hash);
    this.#pump();
  }

  #pump(): void {
    while (this.#active < MAX_DOWNLOADS && !this.#closed) {
      const hash = this.#waiting.shift();
      if (!hash) return;
      this.#active += 1;
      void this.#load(hash)
        .catch((error: unknown) => {
          console.warn(`Could not load file ${hash.slice(0, 8)}`, error);
          return null;
        })
        .then((blob) => {
          this.#active -= 1;
          if (this.#closed) return;
          this.states.set(hash, blob ? { status: 'ready', blob } : { status: 'missing' });
          if (!blob) this.#scheduleRetry();
          for (const wake of this.#settled.splice(0)) wake();
          this.#pump();
        });
    }
  }

  async #load(hash: string): Promise<Blob | null> {
    const saved = await this.#db.get(hash);
    if (saved) {
      await this.#session.addAsset(new Uint8Array(await saved.arrayBuffer()));
      return saved;
    }
    if (this.#session.peers.size === 0) return null;

    const data = await this.fetch(hash, MAX_ASSET_BYTES, (received) => {
      if (!this.#closed) this.states.set(hash, { status: 'loading', received });
    });
    const blob = new Blob([data as Uint8Array<ArrayBuffer>]);
    await this.#db.put(hash, blob);
    return blob;
  }

  /** Gets a file from the others without saving it here. Rejects when nobody has it. */
  async fetch(
    hash: string,
    maxBytes: number,
    onProgress: (received: number) => void = () => {},
  ): Promise<Uint8Array> {
    if (this.#session.peers.size === 0) throw new Error('Nobody else is here');
    const data = await this.#links.request(hash, maxBytes, onProgress);
    if (data && hashAsset(data) === hash) {
      await this.#session.addAsset(data);
      return data;
    }
    // iroh verifies the content itself.
    const fetch = () => this.#session.fetchAsset(hash, maxBytes, onProgress);
    return fetch().catch(async () => {
      this.#session.sendControl({ t: 'asset-wanted', hash });
      await new Promise((resolve) => setTimeout(resolve, PREPARE_MS));
      return fetch();
    });
  }

  /** Someone online may still be downloading the file we want. */
  #scheduleRetry(): void {
    if (this.#retryTimer !== undefined || this.#session.peers.size === 0) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.#retryMissing();
    }, RETRY_MS);
  }

  #retryMissing(): void {
    for (const [hash, state] of [...this.states]) {
      if (state.status !== 'missing') continue;
      this.states.delete(hash);
      this.want(hash);
    }
  }

  /** An object URL that lives as long as the library, or null until loaded. */
  url(hash: string, mime: string): string | null {
    const state = this.states.get(hash);
    if (state?.status !== 'ready') return null;
    const key = `${mime}:${hash}`;
    let url = this.#urls.get(key);
    if (!url) {
      url = URL.createObjectURL(state.blob.slice(0, state.blob.size, mime));
      this.#urls.set(key, url);
    }
    return url;
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    for (const stop of this.#stop) stop();
    for (const wake of this.#settled.splice(0)) wake();
    for (const url of this.#urls.values()) URL.revokeObjectURL(url);
  }
}
