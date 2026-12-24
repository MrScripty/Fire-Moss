<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { playbackPosition, type MediaItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import { formatTime } from '../lib/format';
  import AssetGate from './AssetGate.svelte';
  import SaveButton from './SaveButton.svelte';

  /** Playing, pausing and seeking happen for everyone on the board at once. */
  const { item }: { item: MediaItem } = $props();
  const { assets, board } = getWorkspace();
  /** Correcting less than this while playing would be heard as a stutter. */
  const MAX_DRIFT_S = 0.4;
  const MAX_PAUSED_DRIFT_S = 0.05;
  /** How often others see the timeline move while it is dragged. */
  const SHARE_MS = 100;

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

  // Compared by value: other edits to the item must not disturb playback.
  const shared = $derived(JSON.stringify(item.playback));
  const playing = $derived(item.playback.playing && !ended);

  $effect(() => {
    void shared;
    if (media && duration > 0) follow(media);
  });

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
    if (blocked && media) follow(media);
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
    onended: () => (ended = true),
  };
</script>

<AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
  {#snippet children()}
    <div class="clip {item.type}">
      {#if item.type === 'video'}
        <video
          bind:this={media}
          src={assets.url(item.asset, item.mime)}
          preload="auto"
          playsinline
          {...events}
        ></video>
      {:else}
        <span class="name">{item.name}</span>
        <audio bind:this={media} src={assets.url(item.asset, item.mime)} preload="auto" {...events}
        ></audio>
      {/if}
      <div class="controls" data-interactive>
        <button
          class="play"
          onclick={toggle}
          aria-label="{blocked ? 'Listen to' : playing ? 'Pause' : 'Play'} {item.name}"
        >
          <Icon name={playing && !blocked ? 'pause' : 'play'} size={18} />
        </button>
        <input
          type="range"
          min="0"
          max={duration || 1}
          step="any"
          value={position}
          aria-label="Position in {item.name}"
          aria-valuetext={formatTime(position)}
          oninput={(event) => scrub(event.currentTarget.valueAsNumber)}
          onchange={(event) => release(event.currentTarget.valueAsNumber)}
        />
        <SaveButton {item} />
        <span class="time">{formatTime(position)} / {formatTime(duration)}</span>
      </div>
    </div>
  {/snippet}
</AssetGate>

<style>
  .clip {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: 10px;
    background: var(--ink);
    color: var(--lichen);
  }

  .name {
    padding: 12px 14px 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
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
    padding: 0 12px 0 8px;
    cursor: default;
  }

  .audio .controls {
    margin-bottom: 6px;
  }

  .play {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    flex: none;
    border: 0;
    border-radius: 50%;
    background: var(--seta);
    color: #fff;
  }

  input {
    flex: 1;
    min-width: 0;
    accent-color: var(--tone-moss);
  }

  .time {
    flex: none;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
</style>
