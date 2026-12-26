<script lang="ts">
  import { HOLIDAYS, MOVING, STILL, WEATHER, type Backdrop as Kind } from '../lib/board/backdrop';
  import type { Occasion } from '../lib/effects/occasion';
  import { motion } from '../lib/motion.svelte';
  import Backdrop from './Backdrop.svelte';

  /** Someone who may only look can still keep the background from moving. */
  let {
    chosen = $bindable(),
    holiday,
    canChoose,
  }: { chosen: Kind; holiday: Occasion | null; canChoose: boolean } = $props();

  const NAMES: Record<Kind, string> = {
    mist: 'Mist',
    contours: 'Contours',
    dots: 'Dots',
    grid: 'Grid',
    plain: 'Plain',
    aurora: 'Aurora',
    embers: 'Embers',
    tides: 'Tides',
    ripples: 'Ripples',
    clear: 'Clear',
    rain: 'Rain',
    storm: 'Storm',
    snow: 'Snow',
    fog: 'Fog',
    christmas: 'Christmas',
    'lunar-new-year': 'Lunar New Year',
    halloween: 'Halloween',
  };
  const GROUPS = [
    { name: 'Still', kinds: STILL },
    { name: 'Moving', kinds: MOVING },
    { name: 'Weather', kinds: WEATHER },
    { name: 'Holidays', kinds: HOLIDAYS },
  ] as const;
</script>

<fieldset aria-describedby={canChoose ? 'backdrop-today backdrop-help' : undefined}>
  <legend>Board background</legend>
  {#if canChoose}
    {#if holiday}
      <p id="backdrop-today" class="today">
        It is {NAMES[holiday]}, so the board is dressed up until the holiday is over. Choose another
        background to change that for everyone, or turn off dressing up below to change it only for
        you.
      </p>
    {/if}
    {#each GROUPS as { name, kinds } (name)}
      <div
        class="options"
        role="group"
        aria-label={name}
        style:--columns={kinds === HOLIDAYS ? 3 : 5}
      >
        <span class="kinds" aria-hidden="true">{name}</span>
        {#each kinds as kind (kind)}
          <label>
            <input type="radio" name="backdrop" value={kind} bind:group={chosen} />
            <span class="preview"><Backdrop {kind} x={0} y={0} zoom={1} small /></span>
            {NAMES[kind]}
          </label>
        {/each}
      </div>
    {/each}
    <p id="backdrop-help">Everyone on this board sees the same one.</p>
  {/if}
  <label class="motion">
    <input type="checkbox" bind:checked={motion.allowed} />
    Let backgrounds move on my screen
  </label>
</fieldset>

<style>
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 6px;
  }

  .options {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: 8px;
  }

  .options + .options {
    margin-top: 12px;
  }

  .kinds {
    grid-column: 1 / -1;
    margin-bottom: -4px;
    font-size: 13px;
    color: var(--text-soft);
  }

  .today {
    margin: 0 0 12px;
    border-radius: 9px;
    padding: 9px 12px;
    background: var(--accent-tint);
    color: var(--text);
  }

  .options label {
    display: grid;
    gap: 5px;
    font-size: 13px;
    text-align: center;
    color: var(--text-soft);
    cursor: pointer;
  }

  .options input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .preview {
    position: relative;
    height: 52px;
    overflow: hidden;
    border-radius: 9px;
    box-shadow: 0 0 0 1px var(--line-strong);
    /* Stronger than on the board, to be recognised at this size. */
    --canvas-dot: color-mix(in srgb, var(--text-soft) 65%, transparent);
  }

  .options label:hover,
  .options label:has(:checked) {
    color: var(--text);
  }

  :checked + .preview {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent);
  }

  :focus-visible + .preview {
    outline: 2px solid var(--accent);
    outline-offset: 6px;
  }

  p {
    margin: 6px 0 0;
    font-size: 13px;
    color: var(--text-soft);
  }

  .motion {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    font-size: 14px;
    cursor: pointer;
  }

  .motion input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }

  @media (forced-colors: active) {
    :checked + .preview {
      outline: 2px solid;
    }
  }
</style>
