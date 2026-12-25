<script lang="ts">
  import { MAX_LEVEL, RATE, SILENT } from '../../../lib/editors/audio/arrangement';
  import type { Desk } from '../../../lib/editors/audio/desk.svelte';
  import { removeTrack, setFades, setLevel, shiftTrack } from '../../../lib/editors/audio/edit';
  import { clock, decibels } from '../../../lib/editors/audio/words';
  import Icon from '../../Icon.svelte';

  /** What can be done with the chosen clips, or with the chosen track. */
  interface Props {
    desk: Desk;
    titleOf: (track: string) => string;
    canCut: boolean;
    onCut: () => void;
    onDuplicate: () => void;
    onRemove: (close: boolean) => void;
  }
  const { desk, titleOf, canCut, onCut, onDuplicate, onRemove }: Props = $props();

  const clips = $derived(desk.selected);
  const first = $derived(clips[0]);
  const index = $derived(desk.tracks.findIndex(({ id }) => id === desk.track));
  const track = $derived(desk.tracks[index]);
  /** The lowest position of the slider stands for silence. */
  const LOWEST = SILENT / 2;

  let settle: (() => void) | null = null;

  function level(value: number) {
    settle ??= desk.begin();
    desk.write(setLevel(clips, value <= LOWEST ? SILENT : value));
  }

  function fade(which: 'fadeIn' | 'fadeOut', input: HTMLInputElement) {
    if (Number.isFinite(input.valueAsNumber)) {
      desk.apply(setFades(clips, { [which]: input.valueAsNumber * RATE }));
    }
    // What was typed may be more than there is room for.
    input.value = seconds(first?.[which] ?? 0);
  }

  const seconds = (samples: number) => String(Math.round((samples / RATE) * 100) / 100);
</script>

<div class="inspector" role="group" aria-label={first ? 'Chosen clips' : 'Chosen track'}>
  <button class="wide" disabled={!canCut} title="Cut at the playhead (S)" onclick={onCut}>
    <Icon name="cut" size={18} /> Cut
  </button>
  {#if first}
    <button class="wide" title="Duplicate (Ctrl+D)" onclick={onDuplicate}>
      <Icon name="copy" size={18} /> Duplicate
    </button>
    <button class="wide" title="Delete (Del)" onclick={() => onRemove(false)}>
      <Icon name="trash" size={18} /> Delete
    </button>
    <button
      class="wide"
      aria-label="Delete and close gap"
      title="Delete, and move what follows on the track up (Shift+Del)"
      onclick={() => onRemove(true)}
    >
      <Icon name="close-gap" size={18} /> Close gap
    </button>
    <span class="rule"></span>
    <label class="setting">
      <span>Volume</span>
      <input
        type="range"
        min={LOWEST}
        max={MAX_LEVEL}
        step="0.5"
        value={Math.max(LOWEST, first.level)}
        style:--done="{(100 * (Math.max(LOWEST, first.level) - LOWEST)) / (MAX_LEVEL - LOWEST)}%"
        aria-valuetext={decibels(first.level)}
        title="Double-click for 0 dB"
        oninput={(event) => level(event.currentTarget.valueAsNumber)}
        onchange={() => {
          settle?.();
          settle = null;
        }}
        ondblclick={() => desk.apply(setLevel(clips, 0))}
      />
      <output>{decibels(first.level)}</output>
    </label>
    {#each [['fadeIn', 'Fade in'], ['fadeOut', 'Fade out']] as const as [which, name] (which)}
      <label class="setting">
        <span>{name}</span>
        <span class="number">
          <input
            type="number"
            min="0"
            step="0.1"
            value={seconds(first[which])}
            aria-label="{name}, seconds"
            onchange={(event) => fade(which, event.currentTarget)}
          />
          s
        </span>
      </label>
    {/each}
    <span class="about">
      {#if clips.length > 1}
        {clips.length} clips
      {:else}
        <strong>{first.sound.name}</strong>
        {clock(first.at)} to {clock(first.at + first.length)}
      {/if}
    </span>
  {:else if track}
    <span class="rule"></span>
    <button
      class="icon-button"
      aria-label="Move {titleOf(track.id)} up"
      title="Move the track up"
      disabled={index === 0}
      onclick={() => desk.apply(shiftTrack(desk.arrangement!, track.id, -1))}
    >
      <Icon name="up" size={18} />
    </button>
    <button
      class="icon-button"
      aria-label="Move {titleOf(track.id)} down"
      title="Move the track down"
      disabled={index === desk.tracks.length - 1}
      onclick={() => desk.apply(shiftTrack(desk.arrangement!, track.id, 1))}
    >
      <Icon name="down" size={18} />
    </button>
    <button
      class="wide"
      title="Delete the track and what is on it"
      onclick={() => {
        const name = titleOf(track.id);
        desk.apply(removeTrack(desk.arrangement!, track.id), `Deleted ${name}`);
      }}
    >
      <Icon name="trash" size={18} /> Delete track
    </button>
    <span class="about"><strong>{titleOf(track.id)}</strong></span>
  {:else}
    <span class="about">Choose a clip to change it</span>
  {/if}
</div>

<style>
  .inspector {
    display: flex;
    align-items: center;
    gap: 2px 4px;
    min-height: 48px;
    padding: 5px 12px 5px 8px;
    border-top: 1px solid var(--line);
    background: var(--surface);
    font-size: 13.5px;
  }

  .wide {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 36px;
    flex: none;
    border: 0;
    border-radius: 9px;
    padding: 0 10px 0 7px;
    background: none;
    font-size: 13.5px;
    font-weight: 550;
    white-space: nowrap;
  }

  .wide:hover:not(:disabled) {
    background: var(--hover);
  }

  .rule {
    width: 1px;
    height: 22px;
    flex: none;
    margin: 0 6px;
    background: var(--line);
  }

  .setting {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    margin-right: 10px;
    color: var(--text-soft);
    white-space: nowrap;
  }

  .setting input[type='range'] {
    width: 104px;
  }

  output {
    min-width: 58px;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }

  .number {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .number input {
    width: 58px;
    height: 30px;
    border: 1px solid var(--line-strong);
    border-radius: 7px;
    padding: 0 4px 0 8px;
    background: var(--sunken);
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }

  .about {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }

  strong {
    margin-right: 6px;
    font-weight: 550;
    color: var(--text);
  }

  @media (max-width: 1100px) {
    .inspector {
      flex-wrap: wrap;
    }

    .about {
      display: none;
    }
  }

  @media (max-width: 720px) {
    .inspector {
      justify-content: space-between;
      min-height: 0;
      padding: 4px 8px 6px;
    }

    .rule {
      display: none;
    }

    .wide {
      flex-direction: column;
      gap: 1px;
      height: 46px;
      padding: 0 8px;
      font-size: 11.5px;
    }

    .setting {
      gap: 6px;
      margin: 0;
      font-size: 12.5px;
    }

    .setting:has([type='range']) {
      width: 100%;
    }

    .setting input[type='range'] {
      flex: 1;
    }
  }
</style>
