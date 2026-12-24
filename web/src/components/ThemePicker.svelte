<script lang="ts">
  import { theme, THEMES } from '../lib/theme.svelte';
  import Icon from './Icon.svelte';

  const NAMES = { system: 'System', light: 'Light', dark: 'Dark' };
</script>

<fieldset>
  <legend>Theme</legend>
  <div class="segments">
    {#each THEMES as option (option)}
      <label>
        <input type="radio" name="theme" value={option} bind:group={theme.current} />
        <Icon name={option} size={16} />
        {NAMES[option]}
      </label>
    {/each}
  </div>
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
</style>
