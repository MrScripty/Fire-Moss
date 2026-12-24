/**
 * Screen sharing. A shared screen is an item on the board that shows a live
 * stream: a WebRTC track where a direct link exists, and otherwise a slower
 * series of pictures over iroh, which works on any network.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { Board } from '../board/board';
import type { People } from '../board/presence.svelte';
import type { Point } from '../canvas/geometry';
import type { Lane, Links } from '../net/links';
import { MAX_SCREEN_FRAME } from '../net/protocol';
import type { Session } from '../net/session';
import type { Voice } from '../voice/voice.svelte';
import { FrameGrabber } from './frames';

const WIDTH = 720;
/** Height of the controls below the picture. */
const BAR = 38;
const FRAME_INTERVAL_MS = 300;
/** Gives up on a picture that was never confirmed, and tries the next. */
const FRAME_TIMEOUT_MS = 8000;

/** What to show for someone's screen. */
export type Picture =
  | { kind: 'stream'; stream: MediaStream; mine: boolean }
  /** An object URL of the newest picture. */
  | { kind: 'frame'; url: string };

/** Options that TypeScript does not know yet. Browsers ignore those they do not have. */
interface ShareOptions extends DisplayMediaStreamOptions {
  selfBrowserSurface: 'exclude';
  systemAudio: 'include';
  audio: MediaTrackConstraints & { restrictOwnAudio: boolean };
}

const SHARE: ShareOptions = {
  video: { frameRate: { ideal: 15, max: 30 } },
  // Leaves out what this page plays, above all the voices of the others, who
  // would hear themselves and each other twice.
  audio: { restrictOwnAudio: true },
  selfBrowserSurface: 'exclude',
  systemAudio: 'include',
};

/**
 * Whether the shared sound includes what this page plays. The sound of a
 * browser tab does not. That of the whole computer does, unless the browser
 * says that it leaves this page out, which Chrome does since version 141.
 */
export function repeatsThisPage(stream: MediaStream): boolean {
  const sound: (MediaTrackSettings & { restrictOwnAudio?: boolean }) | undefined = stream
    .getAudioTracks()[0]
    ?.getSettings();
  if (!sound || sound.restrictOwnAudio === true) return false;
  return stream.getVideoTracks()[0]?.getSettings().displaySurface !== 'browser';
}

export function canShareScreen(): boolean {
  return typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

export class Screens {
  /** The item that shows our own screen. */
  sharing = $state<string | null>(null);
  starting = $state(false);
  #mine = $state.raw<MediaStream | null>(null);
  readonly #repeats = $derived(this.#mine !== null && repeatsThisPage(this.#mine));
  /** The shared sound waits while it would repeat what people say to each other. */
  readonly soundHeld = $derived(this.#repeats && this.#talking());
  readonly #streams = new SvelteMap<string, MediaStream>();
  readonly #frames = new SvelteMap<string, string>();

  #session: Session;
  #links: Links;
  #people: People;
  #board: Board;
  #voice: Voice;
  #grabber: FrameGrabber | null = null;
  /** When each peer without a direct link was last sent a picture it has not confirmed. */
  #unconfirmed = new Map<string, number>();
  #frameTimer: ReturnType<typeof setInterval> | undefined;
  #stop: (() => void)[];

  constructor(session: Session, links: Links, people: People, board: Board, voice: Voice) {
    this.#session = session;
    this.#links = links;
    this.#people = people;
    this.#board = board;
    this.#voice = voice;
    this.#stop = [
      $effect.root(() => {
        // Sends the sound, or stops sending it, as people join and leave the voice chat.
        $effect(() => {
          void this.soundHeld;
          this.#reconcile();
        });
      }),
      links.on('change', () => this.#reconcile()),
      links.on('track', (peer, lane, track) => this.#receive(peer, lane, track)),
      session.on('peer-down', (peer) => {
        this.#streams.delete(peer);
        this.#dropFrame(peer);
        this.#unconfirmed.delete(peer);
      }),
      session.on('message', (peer, message) => {
        if (message.kind === 'screen-frame') this.#showFrame(peer, message.data);
        else if (message.kind === 'control' && message.control.t === 'frame-shown') {
          this.#unconfirmed.delete(peer);
        } else if (message.kind === 'presence' && !people.others.get(peer)?.screen) {
          this.#dropFrame(peer);
        }
      }),
    ];
    if (session.canEdit) this.#removeLeftovers();
  }

  /** Whether someone else can be heard. Muted people can listen to the sound. */
  #talking(): boolean {
    return (
      this.#voice.joined &&
      [...this.#people.others.values()].some(({ voice }) => voice && !voice.muted)
    );
  }

  /** A share that ended with a crash or a closed tab leaves its item behind. */
  #removeLeftovers(): void {
    for (const id of this.#board.ids()) {
      const item = this.#board.get(id);
      if (item?.type === 'screen' && item.owner === this.#session.id && id !== this.sharing) {
        this.#board.removeTransient(id);
      }
    }
  }

  /** Null while there is nothing to show, for example after the owner left. */
  picture(item: { id: string; owner: string }): Picture | null {
    if (item.owner === this.#session.id) {
      const stream = item.id === this.sharing ? this.#mine : null;
      return stream && { kind: 'stream', stream, mine: true };
    }
    if (this.#people.others.get(item.owner)?.screen !== item.id) return null;
    const url = this.#frames.get(item.owner);
    const stream = this.#streams.get(item.owner);
    // Pictures only arrive while there is no direct link.
    if (url) return { kind: 'frame', url };
    return stream ? { kind: 'stream', stream, mine: false } : null;
  }

  /** Must be called from a user gesture. Rejects when the person declines. */
  async start(center: Point): Promise<string | null> {
    if (this.sharing || this.starting) return this.sharing;
    this.starting = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia(SHARE);
      const [video] = stream.getVideoTracks();
      if (!video) throw new Error('The browser shared no picture');
      // Sharp text matters more than smooth movement.
      video.contentHint = 'detail';
      // Also fires when sharing is stopped from the browser's own controls.
      video.addEventListener('ended', () => this.stop());
      const { width = 16, height = 9 } = video.getSettings();
      const h = (WIDTH * height) / width + BAR;
      this.#mine = stream;
      this.#grabber = new FrameGrabber(stream);
      this.sharing = this.#board.addTransient({
        type: 'screen',
        owner: this.#session.id,
        x: center.x - WIDTH / 2,
        y: center.y - h / 2,
        w: WIDTH,
        h,
      });
      this.#people.set('screen', this.sharing);
      this.#reconcile();
      this.#frameTimer = setInterval(() => void this.#sendFrames(), FRAME_INTERVAL_MS);
      return this.sharing;
    } finally {
      this.starting = false;
    }
  }

  stop(): void {
    const id = this.sharing;
    if (!id) return;
    clearInterval(this.#frameTimer);
    this.sharing = null;
    for (const track of this.#mine?.getTracks() ?? []) track.stop();
    this.#mine = null;
    this.#grabber?.stop();
    this.#grabber = null;
    this.#unconfirmed.clear();
    this.#people.set('screen', null);
    this.#reconcile();
    this.#board.removeTransient(id);
  }

  #reconcile(): void {
    const video = this.#mine?.getVideoTracks()[0] ?? null;
    const sound = (!this.soundHeld && this.#mine?.getAudioTracks()[0]) || null;
    for (const peer of this.#session.peers) {
      this.#links.setTrack(peer, 'screen', video);
      this.#links.setTrack(peer, 'screen-sound', sound);
      if (this.#links.isDirect(peer)) this.#dropFrame(peer);
    }
  }

  #receive(peer: string, lane: Lane, track: MediaStreamTrack): void {
    if (lane === 'voice') return;
    const tracks = this.#streams.get(peer)?.getTracks() ?? [];
    // A new stream, so that whatever shows it notices the change.
    this.#streams.set(
      peer,
      new MediaStream([...tracks.filter(({ kind }) => kind !== track.kind), track]),
    );
  }

  async #sendFrames(): Promise<void> {
    const now = performance.now();
    const ready = [...this.#session.peers].filter((peer) => {
      if (this.#links.isDirect(peer) || this.#people.keepers.has(peer)) return false;
      return now - (this.#unconfirmed.get(peer) ?? -Infinity) > FRAME_TIMEOUT_MS;
    });
    if (ready.length === 0) return;
    for (const peer of ready) this.#unconfirmed.set(peer, now);
    const data = await this.#grabber?.grab();
    if (!data || data.length > MAX_SCREEN_FRAME || !this.sharing) {
      for (const peer of ready) this.#unconfirmed.delete(peer);
      return;
    }
    for (const peer of ready) this.#session.send({ kind: 'screen-frame', data }, peer);
  }

  #showFrame(peer: string, data: Uint8Array): void {
    this.#session.sendControl({ t: 'frame-shown' }, peer);
    // One may still be on its way when a direct link takes over.
    if (!this.#people.others.get(peer)?.screen || this.#links.isDirect(peer)) return;
    this.#dropFrame(peer);
    const file = new Blob([data as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
    this.#frames.set(peer, URL.createObjectURL(file));
  }

  #dropFrame(peer: string): void {
    const url = this.#frames.get(peer);
    if (!url) return;
    this.#frames.delete(peer);
    URL.revokeObjectURL(url);
  }

  close(): void {
    this.stop();
    for (const stop of this.#stop) stop();
    for (const peer of [...this.#frames.keys()]) this.#dropFrame(peer);
  }
}
