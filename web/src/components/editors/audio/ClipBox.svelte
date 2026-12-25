<script lang="ts">
  import type { Clip } from '../../../lib/editors/audio/arrangement';
  import { gainOf } from '../../../lib/editors/audio/plan';
  import type { SoundState } from '../../../lib/editors/audio/sounds.svelte';
  import type { View } from '../../../lib/editors/audio/view.svelte';
  import { spoken } from '../../../lib/editors/audio/words';
  import { formatBytes } from '../../../lib/format';
  import Wave from './Wave.svelte';

  /** One clip on its track. The pointer is handled by the timeline. */
  interface Props {
    clip: Clip;
    track: string;
    state: SoundState;
    view: View;
    height: number;
    selected: boolean;
    /** Whether the track is heard at all. */
    heard: boolean;
    onfocus: (event: FocusEvent) => void;
  }
  const { clip, track, state, view, height, selected, heard, onfocus }: Props = $props();

  /** What the name takes from the waveform. */
  const LABEL = 20;
  /** Below this, a name would be nothing but dots. */
  const ROOM_FOR_LABEL = 36;

  const x = $derived(view.x(clip.at));
  const width = $derived(Math.max(3, view.x(clip.at + clip.length) - x));
  const wave = $derived(height - LABEL - 2);
  const fadeIn = $derived(clip.fadeIn / view.scale);
  const fadeOut = $derived(clip.fadeOut / view.scale);
  const visible = $derived(x < view.left + view.width * 1.5 && x + width > view.left - view.width);
  const label = $derived(
    `${clip.sound.name}, on ${track}, starts at ${spoken(clip.at)}, ${spoken(clip.length)} long${heard ? '' : ', not heard'}`,
  );
  const problem = $derived.by(() => {
    if (state.status === 'missing') return 'Nobody here has this file yet';
    if (state.status === 'failed') return state.why;
    if (state.status === 'reading') return 'Reading the file';
    if (state.status !== 'loading') return '';
    return `${formatBytes(state.received)} of ${formatBytes(clip.sound.bytes)}`;
  });
</script>

<div
  class={['clip', { selected, silent: !heard, narrow: width < ROOM_FOR_LABEL }]}
  style:left="{x}px"
  style:width="{width}px"
  data-clip={clip.id}
  role="button"
  tabindex="0"
  aria-pressed={selected}
  aria-label={label}
  aria-describedby="clip-keys"
  {onfocus}
>
  {#if visible}
    <span class="name">{clip.sound.name}</span>
    {#if state.status === 'ready'}
      <Wave
        peaks={state.peaks}
        from={clip.from}
        scale={view.scale}
        left={view.left - view.width * 0.5 - x}
        right={Math.min(width, view.left + view.width * 1.5 - x)}
        height={wave}
        gain={gainOf(clip.level)}
        look="{selected} {heard}"
      />
      {#if clip.fadeIn + clip.fadeOut > 0}
        <svg {width} height={wave} viewBox="0 0 {width} {wave}" aria-hidden="true">
          {#if clip.fadeIn > 0}
            <path class="shade" d="M0 0H{fadeIn}L0 {wave / 2}L{fadeIn} {wave}H0z" />
            <path class="slope" d="M0 {wave / 2}L{fadeIn} 0.5" />
          {/if}
          {#if clip.fadeOut > 0}
            {const start = $derived(width - fadeOut)}
            <path class="shade" d="M{width} 0H{start}L{width} {wave / 2}L{start} {wave}H{width}z" />
            <path class="slope" d="M{width} {wave / 2}L{start} 0.5" />
          {/if}
        </svg>
      {/if}
    {:else}
      <span class={['problem', { failed: state.status === 'failed' }]}>{problem}</span>
    {/if}
    <span class="edge start" data-grip="start"></span>
    <span class="edge end" data-grip="end"></span>
    {#if width > 48}
      <span class="fade" data-grip="fadeIn" style:left="{fadeIn}px"></span>
      <span class="fade" data-grip="fadeOut" style:left="{width - fadeOut}px"></span>
    {/if}
  {/if}
</div>

<style>
  .clip {
    --paper: color-mix(in oklab, var(--accent-tint) 70%, var(--surface));
    --ink: var(--accent);
    position: absolute;
    top: 0;
    bottom: 0;
    /* Unlike `hidden`, this lets the name stay in sight while the timeline scrolls. */
    overflow: clip;
    border-radius: 7px;
    background: var(--paper);
    box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 38%, var(--line));
    color: var(--ink);
    cursor: grab;
    touch-action: pan-x pan-y;
    user-select: none;
    -webkit-user-select: none;
  }

  .silent {
    --paper: var(--sunken);
    --ink: var(--text-soft);
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }

  /* A finger scrolls until a clip was chosen, and then moves it. */
  .selected {
    --paper: var(--accent);
    --ink: var(--on-accent);
    box-shadow: none;
    touch-action: none;
  }

  .selected.silent {
    --paper: var(--text-soft);
    --ink: var(--surface);
  }

  .clip:focus-visible {
    outline-offset: 2px;
  }

  .name {
    position: sticky;
    left: calc(var(--head) + 8px);
    display: block;
    width: fit-content;
    max-width: calc(100% - 16px);
    margin-left: 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 550;
    line-height: 20px;
    color: color-mix(in oklab, var(--ink) 55%, var(--text));
    pointer-events: none;
  }

  .selected .name {
    color: var(--ink);
  }

  .narrow .name {
    visibility: hidden;
  }

  svg {
    position: absolute;
    left: 0;
    bottom: 0;
    pointer-events: none;
  }

  .shade {
    fill: var(--paper);
  }

  .slope {
    fill: none;
    stroke: var(--ink);
    stroke-opacity: 0.7;
  }

  .problem {
    position: absolute;
    inset: 20px 0 0;
    display: grid;
    align-content: center;
    padding: 0 8px 14px;
    font-size: 12.5px;
    line-height: 1.3;
  }

  .failed {
    font-weight: 550;
  }

  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 8px;
    max-width: 34%;
    cursor: ew-resize;
  }

  .start {
    left: 0;
  }

  .end {
    right: 0;
  }

  .edge::after {
    content: '';
    position: absolute;
    top: 50%;
    width: 2px;
    height: 18px;
    margin-top: -4px;
    border-radius: 1px;
    background: currentColor;
    opacity: 0;
  }

  .start::after {
    left: 3px;
  }

  .end::after {
    right: 3px;
  }

  .fade {
    position: absolute;
    top: 27px;
    width: 10px;
    height: 10px;
    margin: -5px 0 0 -5px;
    border: 2px solid var(--ink);
    border-radius: 50%;
    background: var(--paper);
    cursor: ew-resize;
    opacity: 0;
  }

  .fade::before {
    content: '';
    position: absolute;
    inset: -5px;
  }

  /* At rest they stay inside the clip, clear of the edges. */
  .fade[data-grip='fadeIn'] {
    translate: 11px 0;
  }

  .fade[data-grip='fadeOut'] {
    translate: -11px 0;
  }

  .clip:hover .edge::after,
  .clip:hover .fade,
  .selected .edge::after,
  .selected .fade {
    opacity: 1;
  }

  @media (pointer: coarse) {
    .edge {
      width: 0;
    }

    .selected .edge {
      width: 22px;
    }

    .fade {
      width: 14px;
      height: 14px;
      margin: -7px 0 0 -7px;
    }

    .fade::before {
      inset: -10px;
    }

    .fade[data-grip='fadeIn'] {
      translate: 30px 0;
    }

    .fade[data-grip='fadeOut'] {
      translate: -30px 0;
    }

    .clip:not(.selected) :is(.fade, .edge) {
      display: none;
    }
  }

  @media (forced-colors: active) {
    .clip {
      border: 1px solid;
    }

    .selected {
      outline: 3px solid Highlight;
    }
  }
</style>
