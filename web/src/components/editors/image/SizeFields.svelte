<script lang="ts">
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { MOST_PIXELS, MOST_SIDE } from '../../../lib/editors/image/surface';

  /** How many pixels the result has. One side follows the other, so that nothing gets squeezed. */
  const { editing }: { editing: Editing } = $props();

  const id = $props.id();
  let refused = $state('');

  function resize(side: 'w' | 'h', input: HTMLInputElement) {
    const wanted = Math.round(input.valueAsNumber);
    const { crop } = editing;
    const scale = wanted / crop[side];
    const [w, h] = [crop.w * scale, crop.h * scale];
    refused = '';
    if (!(wanted >= 1)) refused = 'A picture needs at least one pixel.';
    else if (Math.max(w, h) > MOST_SIDE || w * h > MOST_PIXELS) {
      refused = 'That is more than browsers can handle.';
    }
    // The field has to show what is true again, also when that did not change.
    if (refused) input.value = String(editing.result[side]);
    else editing.change({ scale });
  }
</script>

<fieldset>
  <legend>Size in pixels</legend>
  <div class="sides">
    <label for="{id}-w">Width</label>
    <label for="{id}-h">Height</label>
    {#each ['w', 'h'] as const as side (side)}
      <input
        id="{id}-{side}"
        type="number"
        inputmode="numeric"
        min="1"
        value={editing.result[side]}
        aria-describedby={refused ? `${id}-refused` : undefined}
        onchange={(event) => resize(side, event.currentTarget)}
      />
    {/each}
  </div>
  {#if refused}<p class="refused" id="{id}-refused" role="alert">{refused}</p>{/if}
  {#if editing.edit.scale !== 1}
    <button class="link" onclick={() => editing.change({ scale: 1 })}>
      Use every pixel it has
    </button>
  {/if}
</fieldset>

<style>
  .sides {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 3px 8px;
  }

  label {
    font-size: 13px;
    color: var(--text-soft);
  }

  input {
    width: 100%;
    height: 36px;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    padding: 0 10px;
    background: var(--sunken);
    font-variant-numeric: tabular-nums;
    appearance: textfield;
  }

  input::-webkit-inner-spin-button {
    display: none;
  }

  .refused {
    margin: 0;
    font-size: 13px;
    color: var(--ember);
  }
</style>
