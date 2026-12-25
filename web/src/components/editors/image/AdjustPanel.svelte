<script lang="ts">
  import {
    LOOKS,
    NEUTRAL,
    sameAdjust,
    type Adjust,
    type Adjustment,
  } from '../../../lib/editors/image/adjust';
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { lookPictures } from '../../../lib/editors/image/looks';
  import Slider from './Slider.svelte';

  const { editing }: { editing: Editing } = $props();

  const GROUPS: { name: string; sliders: { name: Adjustment; label: string; min?: number }[] }[] = [
    {
      name: 'Light',
      sliders: [
        { name: 'brightness', label: 'Brightness' },
        { name: 'contrast', label: 'Contrast' },
        { name: 'highlights', label: 'Bright parts' },
        { name: 'shadows', label: 'Dark parts' },
      ],
    },
    {
      name: 'Colour and detail',
      sliders: [
        { name: 'saturation', label: 'Saturation' },
        { name: 'warmth', label: 'Warmth' },
        { name: 'sharpness', label: 'Sharpness', min: 0 },
      ],
    },
  ];

  // svelte-ignore state_referenced_locally
  const pictures = lookPictures(editing.source);
  const now = $derived(editing.edit.adjust);
  const looks: { name: string; adjust: Adjust }[] = [{ name: 'None', adjust: NEUTRAL }, ...LOOKS];
</script>

<fieldset>
  <legend class="visually-hidden">Looks</legend>
  <div class="looks">
    {#each looks as { name, adjust }, index (name)}
      <button
        class="look"
        aria-pressed={sameAdjust(now, adjust)}
        onclick={() => editing.change({ adjust })}
      >
        <img src={pictures[index]} alt="" draggable="false" />
        {name}
      </button>
    {/each}
  </div>
</fieldset>

{#each GROUPS as { name, sliders } (name)}
  <fieldset>
    <legend>{name}</legend>
    {#each sliders as { name, label, min } (name)}
      <Slider
        {label}
        {min}
        value={now[name]}
        onInput={(value) => editing.adjust({ [name]: value }, name)}
        onDone={() => editing.settle()}
      />
    {/each}
  </fieldset>
{/each}

<style>
  .looks {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px 6px;
  }

  .look {
    display: grid;
    gap: 3px;
    border: 0;
    border-radius: 9px;
    padding: 0;
    background: none;
    font-size: 12.5px;
    color: var(--text-soft);
  }

  .look img {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border-radius: 8px;
    object-fit: cover;
  }

  .look:hover,
  .look[aria-pressed='true'] {
    color: var(--text);
  }

  .look[aria-pressed='true'] img {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent);
  }

  @media (max-width: 760px) {
    .looks {
      display: flex;
      overflow-x: auto;
      margin: 0 -14px;
      padding: 4px 14px;
      scrollbar-width: none;
    }

    .look {
      flex: 0 0 58px;
    }
  }
</style>
