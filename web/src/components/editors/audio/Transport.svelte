<script lang="ts">
  import type { Deck } from '../../../lib/editors/audio/deck.svelte';
  import type { Desk } from '../../../lib/editors/audio/desk.svelte';
  import { turnDown } from '../../../lib/editors/audio/edit';
  import type { View } from '../../../lib/editors/audio/view.svelte';
  import { clock } from '../../../lib/editors/audio/words';
  import Icon from '../../Icon.svelte';

  /** Plays it, and shows how loud it gets. */
  interface Props {
    desk: Desk;
    deck: Deck;
    view: View;
    snapping: boolean;
    onLoop: () => void;
  }
  let { desk, deck, view, snapping = $bindable(), onLoop }: Props = $props();

  /** The meter begins here, as anything softer is hardly heard. */
  const FLOOR_DB = -48;
  /** Rounding must not make a mix too loud that was just turned down. */
  const LOUDEST = 1.0005;

  const inDb = (level: number) => 20 * Math.log10(Math.max(1e-6, level));
  const height = (level: number) =>
    `${Math.min(100, Math.max(0, 100 * (1 - inDb(level) / FLOOR_DB)))}%`;
  const excess = $derived(deck.peak && deck.peak.level > LOUDEST ? inDb(deck.peak.level) : 0);
</script>

<div class="transport">
  <div class="group left">
    <button
      class="icon-button"
      aria-label="Undo"
      title="Undo what you did here (Ctrl+Z)"
      disabled={!desk.canUndo}
      onclick={() => desk.undo()}
    >
      <Icon name="undo" />
    </button>
    <button
      class="icon-button"
      aria-label="Redo"
      title="Redo (Ctrl+Shift+Z)"
      disabled={!desk.canRedo}
      onclick={() => desk.redo()}
    >
      <Icon name="redo" />
    </button>
    {#if excess > 0}
      <button
        class="excess"
        title="At {clock(
          deck.peak!.at,
        )} it is louder than a file can hold, which crackles. Turns all tracks down"
        onclick={() => desk.apply(turnDown(desk.arrangement!, Math.ceil(excess * 10 + 0.5) / 10))}
      >
        Too loud<span>{' '}by {excess.toFixed(1)} dB</span>. <u>Turn down</u>
      </button>
    {/if}
  </div>

  <div class="group middle">
    <button
      class="icon-button start"
      aria-label="Go to the start"
      title="Go to the start (Home)"
      onclick={() => {
        deck.seek(0);
        view.reveal(0);
      }}
    >
      <Icon name="start" />
    </button>
    <button
      class="play"
      aria-label={deck.playing ? 'Pause' : 'Play'}
      title={deck.playing ? 'Pause (space)' : 'Play (space)'}
      onclick={() => void deck.toggle()}
    >
      <Icon name={deck.playing ? 'pause' : 'play'} />
    </button>
    <button
      class="icon-button"
      aria-label="Repeat"
      aria-pressed={deck.loop !== null}
      title="Repeat the chosen clips, or everything (L)"
      onclick={onLoop}
    >
      <Icon name="loop" />
    </button>
    <span class="time">
      <strong>{clock(deck.position)}</strong> <span>/ {clock(view.end)}</span>
    </span>
  </div>

  <div class="group right">
    <div class="meter" aria-hidden="true">
      {#each deck.levels as level, side (side)}
        <span class={{ over: level > LOUDEST }}><i style:width={height(level)}></i></span>
      {/each}
    </div>
    <button
      class="icon-button"
      aria-label="Snap"
      aria-pressed={snapping}
      title="Clips meet edges, the playhead and the ruler (N). Hold Alt to turn this around"
      onclick={() => (snapping = !snapping)}
    >
      <Icon name="magnet" />
    </button>
    <span class="zoom">
      <button
        class="icon-button"
        aria-label="Zoom out"
        title="Zoom out (−)"
        onclick={() => void view.zoomTo(view.scale * 1.6)}
      >
        <Icon name="minus" />
      </button>
      <button
        class="icon-button"
        aria-label="Show everything"
        title="Show everything (1)"
        onclick={() => void view.fit()}
      >
        <Icon name="fit" />
      </button>
      <button
        class="icon-button"
        aria-label="Zoom in"
        title="Zoom in (+)"
        onclick={() => void view.zoomTo(view.scale / 1.6)}
      >
        <Icon name="plus" />
      </button>
    </span>
  </div>
</div>

<style>
  .transport {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 12px;
    min-height: 60px;
    padding: 6px 10px;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  .group {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .right {
    justify-content: flex-end;
  }

  .play {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    flex: none;
    margin: 0 4px;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
  }

  .play:hover {
    background: var(--accent-strong);
  }

  .play :global(path),
  .start :global(path) {
    fill: currentColor;
  }

  .time {
    min-width: 150px;
    margin-left: 8px;
    font-size: 13.5px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--text-soft);
  }

  .time strong {
    font-size: 17px;
    font-weight: 600;
    color: var(--text);
  }

  .meter {
    display: grid;
    gap: 3px;
    width: 92px;
    flex: none;
    margin-right: 8px;
  }

  .meter span {
    height: 5px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--line);
  }

  .meter i {
    display: block;
    height: 100%;
    background: var(--accent);
  }

  .meter .over i {
    background: var(--ember);
  }

  .excess {
    min-height: 30px;
    margin-left: 8px;
    border: 0;
    border-radius: 8px;
    padding: 0 10px;
    background: var(--ember-tint);
    font-size: 13px;
    font-weight: 550;
    white-space: nowrap;
    color: var(--ember);
  }

  .zoom {
    display: flex;
  }

  @media (max-width: 960px) {
    .meter {
      width: 56px;
    }
  }

  @media (max-width: 720px) {
    .transport {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 2px 4px;
      padding: 4px 6px 6px;
    }

    .middle {
      order: -1;
      width: 100%;
    }

    .time {
      flex: 1;
      min-width: 0;
      text-align: right;
    }

    .group {
      gap: 0;
    }

    .meter {
      width: 44px;
    }

    .excess span,
    .transport:has(.excess) .meter {
      display: none;
    }
  }
</style>
