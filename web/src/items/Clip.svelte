<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { playbackPosition, type MediaItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import { formatTime } from '../lib/format';
  import AssetGate from './AssetGate.svelte';

  /** Playing, pausing and seeking happen for everyone on the board at once. */
  const { item }: { item: MediaItem } = $props();
  const { assets, board } = getWorkspace();
  const MAX_DRIFT_S = 0.4;

  let media: HTMLMediaElement | undefined = $state();
  let duration = $state(0);
  let position = $state(0);
  let ended = $state(false);
  /** Browsers refuse to play sound before the page was clicked. */
  let blocked = $state(false);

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
    if (Math.abs(element.currentTime - target) > MAX_DRIFT_S) {
      element.currentTime = Math.min(target, duration);
    }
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
      position = (event.currentTarget as HTMLMediaElement).currentTime;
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
          step="0.1"
          value={position}
          aria-label="Position in {item.name}"
          aria-valuetext={formatTime(position)}
          onchange={(event) => {
            ended = false;
            share(playing, event.currentTarget.valueAsNumber);
          }}
        />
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
