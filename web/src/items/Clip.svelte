<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { playbackPosition, type MediaItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';
  import { formatTime } from '../lib/format';
  import AssetGate from './AssetGate.svelte';
  import SaveButton from './SaveButton.svelte';

  /** Playing, pausing and seeking happen for everyone on the board at once. */
  const { item }: { item: MediaItem } = $props();
  const workspace = getSurroundings();
  const { assets, board, canOperate, comments } = workspace;
  /** Correcting less than this while playing would be heard as a stutter. */
  const MAX_DRIFT_S = 0.4;
  const MAX_PAUSED_DRIFT_S = 0.05;
  /** How often others see the timeline move while it is dragged. */
  const SHARE_MS = 100;

  /** The arrangement of this sound was changed, and what plays here was not. */
  const unsaved = $derived(item.type === 'audio' && board.arrangementState(item.id) === 'changed');

  let media: HTMLMediaElement | undefined = $state();
  let duration = $state(0);
  let position = $state(0);
  let ended = $state(false);
  /** Browsers refuse to play sound before the page was clicked. */
  let blocked = $state(false);
  /** Whether it was playing when someone here started dragging the timeline. */
  let scrubbing: { resume: boolean } | null = null;
  let lastShared = 0;
  let shareTimer: ReturnType<typeof setTimeout> | undefined;
  /** Where to go once the picture at the previous position is ready. */
  let wanted: number | null = null;

  /** Set while this person looks at a comment, without moving the clip for others. */
  const alone = $derived(comments.momentFor(item.id));
  let aloneAt: number | null = null;

  let root: HTMLElement | undefined = $state();
  let line: HTMLElement | undefined = $state();
  let track = $state.raw<{ x: number; y: number; w: number } | null>(null);
  let aspect = $state(0);
  $effect(() => {
    if (!root || !line) return;
    const [outer, inner] = [root, line];
    const observer = new ResizeObserver(() => {
      const { offsetLeft, offsetTop, offsetWidth: w, offsetHeight } = inner;
      const y = offsetTop - outer.offsetTop + offsetHeight / 2;
      track = { x: offsetLeft - outer.offsetLeft, y, w };
    });
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  });
  $effect(() =>
    comments.describe(item.id, {
      time: () => media?.currentTime ?? 0,
      ...(aspect && { aspect }),
      ...(track && duration > 0 && { track: { ...track, duration } }),
    }),
  );

  // Compared by value: other edits to the item must not disturb playback.
  const shared = $derived(JSON.stringify(item.playback));
  const playing = $derived(alone ? alone.playing : item.playback.playing && !ended);

  $effect(() => {
    void shared;
    if (!media || duration === 0) return;
    if (alone) goAlone(media, alone);
    else {
      aloneAt = null;
      follow(media);
    }
  });

  function goAlone(
    element: HTMLMediaElement,
    { time, playing: wanted }: { time: number; playing: boolean },
  ) {
    ended = false;
    if (aloneAt !== time) {
      aloneAt = time;
      position = time;
      seek(element, Math.min(time, duration));
    }
    if (!wanted) element.pause();
    else {
      element.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.warn('Could not play the clip', error);
        comments.playAlone(false);
      });
    }
  }

  function follow(element: HTMLMediaElement) {
    const target = playbackPosition(item.playback, Date.now());
    ended = item.playback.playing && target >= duration;
    const allowed = item.playback.playing ? MAX_DRIFT_S : MAX_PAUSED_DRIFT_S;
    if (Math.abs(element.currentTime - target) > allowed) seek(element, Math.min(target, duration));
    if (!item.playback.playing || ended) {
      element.pause();
      return;
    }
    element.play().then(
      () => (blocked = false),
      (error: unknown) => {
        // AbortError only means a newer play or pause replaced this one.
        if (error instanceof DOMException && error.name === 'NotAllowedError') blocked = true;
      },
    );
  }

  /** Seeking again before the last seek is done would never show a picture. */
  function seek(element: HTMLMediaElement, to: number) {
    if (element.seeking) {
      wanted = to;
      return;
    }
    wanted = null;
    element.currentTime = to;
  }

  /** Everyone's picture follows the timeline while it is dragged. */
  function scrub(to: number) {
    if (alone) {
      comments.playAlone(false, to);
      return;
    }
    scrubbing ??= { resume: playing };
    ended = false;
    position = to;
    if (media) {
      media.pause();
      seek(media, to);
    }
    // Always ends with the newest position, also when the pointer comes to rest.
    shareTimer ??= setTimeout(
      () => {
        shareTimer = undefined;
        lastShared = performance.now();
        share(false, position);
      },
      Math.max(0, lastShared + SHARE_MS - performance.now()),
    );
  }

  function stopSharingSoon() {
    clearTimeout(shareTimer);
    shareTimer = undefined;
  }
  onDestroy(stopSharingSoon);

  function release(to: number) {
    if (alone) return;
    const resume = scrubbing?.resume ?? playing;
    scrubbing = null;
    stopSharingSoon();
    ended = false;
    position = to;
    share(resume, to);
  }

  function share(nowPlaying: boolean, at: number) {
    board.setPlayback(item.id, { playing: nowPlaying, position: at, at: Date.now() });
  }

  function toggle() {
    if (alone) comments.playAlone(!alone.playing);
    else if (blocked && media) follow(media);
    else share(!playing, ended || position >= duration ? 0 : position);
  }

  const events = {
    ondurationchange: (event: Event) => {
      const { duration: length } = event.currentTarget as HTMLMediaElement;
      if (Number.isFinite(length)) duration = length;
    },
    ontimeupdate: (event: Event) => {
      const element = event.currentTarget as HTMLMediaElement;
      if (!scrubbing && !element.seeking) position = element.currentTime;
    },
    onseeked: (event: Event) => {
      const element = event.currentTarget as HTMLMediaElement;
      if (wanted !== null) seek(element, wanted);
      else if (!scrubbing) position = element.currentTime;
    },
    onended: () => {
      if (alone) comments.playAlone(false);
      else ended = true;
    },
  };
</script>

<AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
  {#snippet children()}
    <div class="card clip {item.type}" bind:this={root}>
      {#if item.type === 'video'}
        <video
          bind:this={media}
          src={assets.url(item.asset, item.mime)}
          preload="auto"
          playsinline
          muted={workspace.quiet}
          onloadedmetadata={({ currentTarget }) => {
            const { videoWidth: w, videoHeight: h } = currentTarget as HTMLVideoElement;
            aspect = h > 0 ? w / h : 0;
          }}
          {...events}
        ></video>
      {:else}
        <div class="title">
          <span class="name">{item.name}</span>
          {#if unsaved}<span class="unsaved">Edited, not saved yet</span>{/if}
        </div>
        <audio
          bind:this={media}
          src={assets.url(item.asset, item.mime)}
          preload="auto"
          muted={workspace.quiet}
          {...events}
        ></audio>
      {/if}
      <div class="controls" data-interactive>
        <!-- Someone who may only look has nothing to press, unless their own
             browser waits for a click before it plays any sound, or they look at a
             comment, which nobody else notices. -->
        {#if canOperate || blocked || alone}
          <button
            class="play"
            onclick={toggle}
            aria-label="{blocked ? 'Listen to' : playing ? 'Pause' : 'Play'} {item.name}"
          >
            <Icon name={playing && !blocked ? 'pause' : 'play'} size={18} />
          </button>
        {/if}
        {#if canOperate || alone}
          <input
            bind:this={line}
            type="range"
            min="0"
            max={duration || 1}
            style:--done="{(100 * position) / (duration || 1)}%"
            step="any"
            value={position}
            aria-label="Position in {item.name}"
            aria-valuetext={formatTime(position)}
            oninput={(event) => scrub(event.currentTarget.valueAsNumber)}
            onchange={(event) => release(event.currentTarget.valueAsNumber)}
          />
        {:else}
          <progress
            bind:this={line}
            value={position}
            max={duration || 1}
            aria-label="Position in {item.name}"
          ></progress>
        {/if}
        <span class="time">{formatTime(position)} / {formatTime(duration)}</span>
        <SaveButton {item} />
      </div>
    </div>
  {/snippet}
</AssetGate>

<style>
  .clip {
    display: flex;
    flex-direction: column;
  }

  .title {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 12px 14px 0;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14.5px;
    font-weight: 550;
  }

  .unsaved {
    flex: none;
    font-size: 12px;
    color: var(--text-soft);
  }

  video {
    flex: 1;
    min-height: 0;
    width: 100%;
    background: #000;
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: auto;
    height: 44px;
    flex: none;
    padding: 0 6px 0 8px;
    cursor: default;
  }

  .audio .controls {
    margin-bottom: 4px;
    padding-left: 12px;
  }

  .play {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    flex: none;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
  }

  .play:hover {
    background: var(--accent-strong);
  }

  .play :global(path) {
    fill: currentColor;
  }

  input {
    --track: linear-gradient(to right, var(--accent) var(--done), var(--line-strong) var(--done));
    flex: 1;
    min-width: 0;
    height: 20px;
    margin: 0;
    appearance: none;
    border-radius: 6px;
    background: none;
    cursor: pointer;
  }

  /* Browsers drop a rule that names a part they do not know, so each has its own. */
  input::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: var(--track);
  }

  input::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: var(--track);
  }

  input::-webkit-slider-thumb {
    width: 12px;
    height: 12px;
    margin-top: -4px;
    appearance: none;
    border-radius: 50%;
    background: var(--accent);
  }

  input::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
  }

  progress {
    flex: 1;
    min-width: 0;
    height: 4px;
    appearance: none;
    border: 0;
    border-radius: 2px;
    overflow: hidden;
    background: var(--line-strong);
  }

  progress::-webkit-progress-bar {
    background: var(--line-strong);
  }

  progress::-webkit-progress-value {
    background: var(--accent);
  }

  progress::-moz-progress-bar {
    background: var(--accent);
  }

  .time {
    flex: none;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }
</style>
