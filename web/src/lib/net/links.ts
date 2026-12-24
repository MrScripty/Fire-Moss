/**
 * Direct browser-to-browser connections.
 *
 * iroh traffic between browsers passes through a relay, because browsers
 * cannot send raw UDP. WebRTC can connect browsers directly, so every pair of
 * members also tries to set up a WebRTC link, using their authenticated iroh
 * connection for signalling. Voice and large files prefer it. When it cannot
 * be established both keep working over iroh.
 */
import { Emitter } from '../emitter';
import type { Signal } from './protocol';
import type { Session } from './session';

const RESTART_AFTER_MS = 15_000;
const MAX_CHUNK = 64 * 1024;
const BUFFER_HIGH = 1024 * 1024;
const BUFFER_LOW = 256 * 1024;
const TRANSFER_STALL_MS = 15_000;

/**
 * What each side can send, in the order every first offer lists it. Agreeing on
 * all of it up front means that starting to talk or share needs no new offer.
 */
const LANES = [
  { lane: 'voice', kind: 'audio' },
  { lane: 'screen', kind: 'video' },
  { lane: 'screen-sound', kind: 'audio' },
] as const;
export type Lane = (typeof LANES)[number]['lane'];

/** Enough for readable text at full HD without filling a home connection. */
const SCREEN_BITRATE = 2_500_000;

const enum Part {
  Data = 0,
  End = 1,
  Missing = 2,
}

interface Transfer {
  chunks: Uint8Array[];
  received: number;
  maxSize: number;
  onProgress(received: number): void;
  settle(result: Uint8Array | null): void;
}

/** Looks up a file that peers may ask for. */
export type AssetSource = (hash: string) => Promise<Blob | null>;

class PeerLink {
  #pc: RTCPeerConnection;
  #channel: RTCDataChannel;
  #sendSignal: (signal: Signal) => void;
  #source: AssetSource;
  /** One side makes every offer, so offers never collide. */
  #offers: boolean;
  #senders = new Map<Lane, RTCRtpSender>();
  #outgoing = new Map<Lane, MediaStreamTrack | null>();
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  #transfers = new Map<number, Transfer>();
  #nextTransfer = 0;
  #closed = false;

  constructor(options: {
    offers: boolean;
    stunUrls: string[];
    signal: (signal: Signal) => void;
    source: AssetSource;
    onState: () => void;
    onTrack: (lane: Lane, track: MediaStreamTrack) => void;
  }) {
    this.#offers = options.offers;
    this.#sendSignal = options.signal;
    this.#source = options.source;
    this.#pc = new RTCPeerConnection({
      iceServers: options.stunUrls.length > 0 ? [{ urls: options.stunUrls }] : [],
    });

    this.#pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.#sendSignal({ kind: 'candidate', candidate: candidate.toJSON() });
    };
    this.#pc.ontrack = ({ track, transceiver }) => {
      const lane = LANES[this.#pc.getTransceivers().indexOf(transceiver)];
      if (lane?.kind === track.kind) options.onTrack(lane.lane, track);
    };
    this.#pc.onconnectionstatechange = () => {
      if (this.#pc.connectionState === 'failed') this.#scheduleRestart();
      options.onState();
    };

    this.#channel = this.#pc.createDataChannel('assets', { negotiated: true, id: 0 });
    this.#channel.binaryType = 'arraybuffer';
    this.#channel.bufferedAmountLowThreshold = BUFFER_LOW;
    this.#channel.onopen = options.onState;
    this.#channel.onclose = () => {
      this.#failTransfers();
      options.onState();
    };
    this.#channel.onmessage = ({ data }) => this.#onChannelMessage(data);

    if (this.#offers) {
      for (const { lane, kind } of LANES) {
        this.#senders.set(lane, this.#pc.addTransceiver(kind, { direction: 'sendrecv' }).sender);
      }
      this.#pc.onnegotiationneeded = () => void this.#offer();
    }
  }

  get connected(): boolean {
    return this.#pc.connectionState === 'connected';
  }

  /** Sends `track` to the peer, or nothing when it is null. */
  setTrack(lane: Lane, track: MediaStreamTrack | null): void {
    if (track === (this.#outgoing.get(lane) ?? null)) return;
    this.#outgoing.set(lane, track);
    void this.#applyTrack(lane);
  }

  async #applyTrack(lane: Lane): Promise<void> {
    const sender = this.#senders.get(lane);
    if (!sender) return;
    try {
      const track = this.#outgoing.get(lane) ?? null;
      await sender.replaceTrack(track);
      if (track && lane === 'screen') await limitBitrate(sender);
    } catch (error) {
      if (!this.#closed) console.warn(`Could not switch the ${lane} track`, error);
    }
  }

  async #offer(): Promise<void> {
    try {
      await this.#pc.setLocalDescription();
      this.#sendDescription();
    } catch (error) {
      if (!this.#closed) console.warn('Could not offer a direct connection', error);
    }
  }

  #sendDescription(): void {
    const description = this.#pc.localDescription;
    if (description?.type === 'offer' || description?.type === 'answer') {
      this.#sendSignal({ kind: 'description', type: description.type, sdp: description.sdp });
    }
  }

  async receive(signal: Signal): Promise<void> {
    try {
      if (signal.kind === 'candidate') {
        await this.#pc.addIceCandidate(signal.candidate);
        return;
      }
      if ((signal.type === 'offer') === this.#offers) return;
      await this.#pc.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
      if (signal.type === 'offer') await this.#answer();
      else await this.#applyTrack('screen');
    } catch (error) {
      if (!this.#closed) console.warn('Direct connection signalling failed', error);
    }
  }

  async #answer(): Promise<void> {
    this.#pc.getTransceivers().forEach((transceiver, index) => {
      const lane = LANES[index];
      if (lane?.kind !== transceiver.receiver.track.kind) return;
      transceiver.direction = 'sendrecv';
      this.#senders.set(lane.lane, transceiver.sender);
    });
    await this.#pc.setLocalDescription();
    this.#sendDescription();
    await Promise.all(LANES.map(({ lane }) => this.#applyTrack(lane)));
  }

  #scheduleRestart(): void {
    if (!this.#offers || this.#restartTimer !== undefined) return;
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = undefined;
      if (!this.#closed && !this.connected) this.#pc.restartIce();
    }, RESTART_AFTER_MS);
  }

  /** Resolves with null when the peer lacks the file or the link breaks. */
  request(
    hash: string,
    maxSize: number,
    onProgress: (received: number) => void,
  ): Promise<Uint8Array | null> {
    if (this.#channel.readyState !== 'open') return Promise.resolve(null);
    const id = this.#nextTransfer;
    this.#nextTransfer += 1;
    return new Promise((resolve) => {
      let stall: ReturnType<typeof setTimeout>;
      const settle = (result: Uint8Array | null) => {
        clearTimeout(stall);
        this.#transfers.delete(id);
        resolve(result);
      };
      const watch = () => {
        clearTimeout(stall);
        stall = setTimeout(() => settle(null), TRANSFER_STALL_MS);
      };
      this.#transfers.set(id, {
        chunks: [],
        received: 0,
        maxSize,
        onProgress: (received) => {
          watch();
          onProgress(received);
        },
        settle,
      });
      watch();
      this.#channel.send(JSON.stringify({ id, hash }));
    });
  }

  #onChannelMessage(data: unknown): void {
    if (typeof data === 'string') {
      void this.#serve(data).catch((error) => {
        if (!this.#closed) console.warn('Sending a file failed', error);
      });
    } else if (data instanceof ArrayBuffer && data.byteLength >= 5) {
      this.#receivePart(data);
    }
  }

  #receivePart(data: ArrayBuffer): void {
    const view = new DataView(data);
    const transfer = this.#transfers.get(view.getUint32(0, true));
    if (!transfer) return;
    switch (view.getUint8(4)) {
      case Part.Data: {
        const chunk = new Uint8Array(data, 5);
        transfer.received += chunk.length;
        if (transfer.received > transfer.maxSize) {
          transfer.settle(null);
          return;
        }
        transfer.chunks.push(chunk);
        transfer.onProgress(transfer.received);
        break;
      }
      case Part.End: {
        const whole = new Uint8Array(transfer.received);
        let offset = 0;
        for (const chunk of transfer.chunks) {
          whole.set(chunk, offset);
          offset += chunk.length;
        }
        transfer.settle(whole);
        break;
      }
      default:
        transfer.settle(null);
    }
  }

  async #serve(request: string): Promise<void> {
    const { id, hash } = JSON.parse(request) as { id: unknown; hash: unknown };
    if (typeof id !== 'number' || typeof hash !== 'string') return;
    const blob = await this.#source(hash);
    if (!blob) {
      this.#sendPart(id, Part.Missing);
      return;
    }
    const limit = Math.min(MAX_CHUNK, (this.#pc.sctp?.maxMessageSize ?? MAX_CHUNK) - 5);
    for (let offset = 0; offset < blob.size; offset += limit) {
      const chunk = await blob.slice(offset, offset + limit).arrayBuffer();
      await this.#drained();
      this.#sendPart(id, Part.Data, new Uint8Array(chunk));
    }
    this.#sendPart(id, Part.End);
  }

  #sendPart(id: number, part: Part, data = new Uint8Array()): void {
    const message = new Uint8Array(5 + data.length);
    const view = new DataView(message.buffer);
    view.setUint32(0, id, true);
    view.setUint8(4, part);
    message.set(data, 5);
    this.#channel.send(message);
  }

  /** Waits until the channel can take more without hoarding memory. */
  #drained(): Promise<void> {
    if (this.#channel.bufferedAmount < BUFFER_HIGH) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const stop = () => {
        this.#channel.removeEventListener('bufferedamountlow', onLow);
        this.#channel.removeEventListener('close', onClose);
      };
      const onLow = () => {
        stop();
        resolve();
      };
      const onClose = () => {
        stop();
        reject(new Error('the direct connection closed'));
      };
      this.#channel.addEventListener('bufferedamountlow', onLow);
      this.#channel.addEventListener('close', onClose);
    });
  }

  #failTransfers(): void {
    for (const transfer of [...this.#transfers.values()]) transfer.settle(null);
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#restartTimer);
    this.#failTransfers();
    this.#pc.close();
  }
}

/** Only possible once a connection has been agreed on. */
async function limitBitrate(sender: RTCRtpSender): Promise<void> {
  const parameters = sender.getParameters();
  if (!parameters.encodings?.length) return;
  for (const encoding of parameters.encodings) encoding.maxBitrate = SCREEN_BITRATE;
  parameters.degradationPreference = 'maintain-resolution';
  await sender.setParameters(parameters);
}

export type LinkEvents = {
  /** A link connected, disconnected, or was created or removed. */
  change: [peer: string];
  track: [peer: string, lane: Lane, track: MediaStreamTrack];
};

export class Links extends Emitter<LinkEvents> {
  #links = new Map<string, PeerLink>();
  #stop: (() => void)[];

  constructor(session: Session, stunUrls: string[], source: AssetSource) {
    super();
    this.#stop = [
      session.on('peer-up', (peer) => {
        this.#remove(peer);
        const link = new PeerLink({
          offers: session.id < peer,
          stunUrls,
          signal: (signal) => session.sendControl({ t: 'rtc', signal }, peer),
          source,
          onState: () => this.emit('change', peer),
          onTrack: (lane, track) => this.emit('track', peer, lane, track),
        });
        this.#links.set(peer, link);
        this.emit('change', peer);
      }),
      session.on('peer-down', (peer) => this.#remove(peer)),
      session.on('message', (peer, message) => {
        if (message.kind === 'control' && message.control.t === 'rtc') {
          void this.#links.get(peer)?.receive(message.control.signal);
        }
      }),
    ];
  }

  isDirect(peer: string): boolean {
    return this.#links.get(peer)?.connected ?? false;
  }

  /** Sends `track` to the peer over their direct link, once there is one. */
  setTrack(peer: string, lane: Lane, track: MediaStreamTrack | null): void {
    this.#links.get(peer)?.setTrack(lane, track);
  }

  /** Asks each directly connected peer in turn. The caller verifies the data. */
  async request(
    hash: string,
    maxSize: number,
    onProgress: (received: number) => void,
  ): Promise<Uint8Array | null> {
    for (const link of [...this.#links.values()]) {
      if (!link.connected) continue;
      const data = await link.request(hash, maxSize, onProgress);
      if (data) return data;
    }
    return null;
  }

  /** Gives up on a direct link to a member that never uses one. */
  drop(peer: string): void {
    this.#remove(peer);
  }

  #remove(peer: string): void {
    const link = this.#links.get(peer);
    if (!link) return;
    this.#links.delete(peer);
    link.close();
    this.emit('change', peer);
  }

  close(): void {
    for (const stop of this.#stop) stop();
    for (const peer of [...this.#links.keys()]) this.#remove(peer);
  }
}
