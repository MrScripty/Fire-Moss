<script lang="ts">
  import { effects } from '../lib/effects/effects.svelte';

  /** What each person decides for their own screen. */
</script>

<fieldset>
  <legend>Effects on my screen</legend>
  <label class="choice">
    <input type="checkbox" bind:checked={effects.holidays} />
    Dress up on Christmas, Lunar New Year and Halloween
  </label>
  <label class="choice">
    <input type="checkbox" bind:checked={effects.animations} />
    Animate items when they are added or deleted
  </label>
  <label class="choice">
    <input type="checkbox" bind:checked={effects.sounds} />
    Play short sounds when I add or delete something, and a greeting on holidays
  </label>
</fieldset>

<style>
  fieldset {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 6px;
  }

  .choice {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    cursor: pointer;
  }

  input {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }
</style>
