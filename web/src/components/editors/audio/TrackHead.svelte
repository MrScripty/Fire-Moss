<script lang="ts">
  import {
    MAX_LEVEL,
    MAX_TRACK_NAME,
    SILENT,
    type Track,
  } from '../../../lib/editors/audio/arrangement';
  import { setTrack } from '../../../lib/editors/audio/edit';
  import type { Desk } from '../../../lib/editors/audio/desk.svelte';
  import { decibels } from '../../../lib/editors/audio/words';

  /** The name of a track and how it is heard. */
  interface Props {
    desk: Desk;
    track: Track;
    /** What it is called when nobody named it. */
    title: string;
    chosen: boolean;
  }
  const { desk, track, title, chosen }: Props = $props();

  let settle: (() => void) | null = null;

  function rename(name: string) {
    if (name.trim() !== track.name) desk.apply(setTrack(track, { name: name.trim() }));
  }
</script>

<div class={['head', { chosen }]} data-head={track.id}>
  <input
    class="name"
    value={track.name}
    placeholder={title}
    maxlength={MAX_TRACK_NAME}
    aria-label="Name of {title}"
    onfocus={() => {
      desk.track = track.id;
      desk.selection.clear();
    }}
    onchange={(event) => rename(event.currentTarget.value)}
    onkeydown={(event) => {
      if (event.key === 'Enter') event.currentTarget.blur();
    }}
  />
  <div class="keys">
    <button
      class="mute"
      aria-pressed={track.mute}
      aria-label="Mute {title}"
      title="Mute"
      onclick={() => desk.apply(setTrack(track, { mute: !track.mute }))}
    >
      M
    </button>
    <button
      class="solo"
      aria-pressed={track.solo}
      aria-label="Hear only {title}"
      title="Solo: hear only this"
      onclick={() => desk.apply(setTrack(track, { solo: !track.solo }))}
    >
      S
    </button>
  </div>
  <input
    class="level"
    type="range"
    min={SILENT / 2}
    max={MAX_LEVEL}
    step="0.5"
    value={Math.max(SILENT / 2, track.level)}
    style:--done="{(100 * (Math.max(SILENT / 2, track.level) - SILENT / 2)) /
      (MAX_LEVEL - SILENT / 2)}%"
    aria-label="Volume of {title}"
    aria-valuetext={decibels(track.level)}
    title="{decibels(track.level)}. Double-click for 0 dB"
    oninput={(event) => {
      const value = event.currentTarget.valueAsNumber;
      settle ??= desk.begin();
      desk.write(setTrack(track, { level: value <= SILENT / 2 ? SILENT : value }));
    }}
    onchange={() => {
      settle?.();
      settle = null;
    }}
    ondblclick={() => desk.apply(setTrack(track, { level: 0 }))}
  />
</div>

<style>
  .head {
    display: grid;
    grid-template: auto auto / 1fr auto;
    align-content: center;
    align-items: center;
    gap: 8px 6px;
    height: 100%;
    padding: 0 10px 0 6px;
  }

  .name {
    width: 100%;
    min-width: 0;
    height: 26px;
    border: 1px solid transparent;
    border-radius: 6px;
    padding: 0 6px;
    background: none;
    font-size: 14px;
    font-weight: 550;
    text-overflow: ellipsis;
  }

  .name:hover {
    background: var(--hover);
  }

  .name:focus {
    border-color: var(--line-strong);
    background: var(--surface);
  }

  .keys {
    display: flex;
    gap: 3px;
  }

  button {
    width: 26px;
    height: 26px;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0;
    background: var(--surface);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-soft);
  }

  button:hover {
    color: var(--text);
    border-color: var(--line-strong);
  }

  .mute[aria-pressed='true'] {
    border-color: transparent;
    background: var(--ember-tint);
    color: var(--ember);
  }

  .solo[aria-pressed='true'] {
    border-color: transparent;
    background: var(--accent);
    color: var(--on-accent);
  }

  .level {
    grid-column: 1 / -1;
    margin-left: 7px;
  }

  .chosen {
    background: color-mix(in oklab, var(--accent-tint) 50%, transparent);
  }

  @media (max-width: 720px) {
    .head {
      grid-template: auto / minmax(60px, 1fr) auto 90px;
      gap: 8px;
      padding: 0 10px 0 4px;
    }

    .name {
      font-size: 13px;
    }

    .level {
      grid-column: auto;
      margin-left: 0;
    }

    button {
      width: 30px;
      height: 28px;
    }
  }
</style>
