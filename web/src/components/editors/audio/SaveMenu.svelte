<script lang="ts">
  import { sizeOf, type Format } from '../../../lib/editors/audio/encode';
  import { formatBytes } from '../../../lib/format';
  import Icon from '../../Icon.svelte';

  /** Saves the mix, and says where to and as what. */
  interface Props {
    /** Why it cannot be saved now, or nothing. */
    blocked: string;
    /** From 0 to 1 while it is being saved. */
    progress: number | null;
    /** Whether this browser can write small files. Null until that is known. */
    canCompress: boolean | null;
    length: number;
    channels: number;
    format: Format;
    onSave: (asNew: boolean) => void;
    onCancel: () => void;
  }
  let {
    blocked,
    progress,
    canCompress,
    length,
    channels,
    format = $bindable(),
    onSave,
    onCancel,
  }: Props = $props();

  let open = $state(false);
  let root: HTMLElement;
  let more: HTMLButtonElement | undefined = $state();

  const FORMATS: { format: Format; name: string; about: string }[] = [
    { format: 'opus', name: 'Small file', about: 'Opus, good for listening and sharing' },
    { format: 'wav', name: 'Exact', about: 'WAV, for work in other programs' },
  ];

  function save(asNew: boolean) {
    open = false;
    onSave(asNew);
  }

  export function dismiss(): boolean {
    const wasOpen = open;
    open = false;
    if (wasOpen) more?.focus();
    return wasOpen;
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && !root.contains(event.target as Node)) open = false;
  }}
/>

<div class="save" bind:this={root}>
  {#if progress !== null}
    <span class="progress" role="status">
      Saving
      <progress value={progress} max="1" aria-label="Saving the mix"></progress>
    </span>
    <button class="button" onclick={onCancel}>Cancel</button>
  {:else}
    <button
      class="button primary main"
      disabled={blocked !== ''}
      title={blocked || 'Put this on the board as a new version, for everyone (Ctrl+S)'}
      onclick={() => save(false)}
    >
      Save
    </button>
    <button
      bind:this={more}
      class="button primary more"
      aria-label="Ways to save"
      aria-expanded={open}
      aria-controls="save-menu"
      title="Ways to save"
      onclick={() => (open = !open)}
    >
      <Icon name="down" size={16} />
    </button>
    {#if open}
      <div class="panel menu" id="save-menu">
        <fieldset>
          <legend>Save as</legend>
          {#each FORMATS as one (one.format)}
            <label>
              <input
                type="radio"
                name="format"
                checked={format === one.format}
                disabled={one.format === 'opus' && canCompress !== true}
                onchange={() => (format = one.format)}
              />
              <span>
                <strong>{one.name}</strong>
                <small>
                  {one.format === 'opus' && canCompress === false
                    ? 'This browser cannot write these'
                    : `${one.about}, about ${formatBytes(sizeOf(one.format, length, channels))}`}
                </small>
              </span>
            </label>
          {/each}
        </fieldset>
        <button class="button" disabled={blocked !== ''} onclick={() => save(true)}>
          Save as a new clip
        </button>
        <p>
          {blocked ||
            'Save replaces the sound on the board and keeps the one before as a version. A new clip goes beside it.'}
        </p>
      </div>
    {/if}
  {/if}
</div>

<style>
  .save {
    position: relative;
    display: flex;
    align-items: center;
    gap: 1px;
  }

  .main {
    border-radius: 9px 0 0 9px;
  }

  .more {
    width: 32px;
    border-radius: 0 9px 9px 0;
    padding: 0;
  }

  .progress {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-right: 10px;
    font-size: 13.5px;
    color: var(--text-soft);
  }

  progress {
    width: 90px;
    height: 6px;
    accent-color: var(--accent);
  }

  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    z-index: 10;
    display: grid;
    gap: 12px;
    width: 300px;
    max-width: calc(100vw - 32px);
    padding: 14px;
  }

  fieldset {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 6px;
  }

  label {
    display: flex;
    gap: 10px;
    padding: 4px 0;
    cursor: pointer;
  }

  label input {
    margin: 4px 0 0;
    accent-color: var(--accent);
  }

  strong {
    display: block;
    font-size: 14px;
    font-weight: 550;
  }

  small {
    display: block;
    font-size: 13px;
    line-height: 1.35;
    color: var(--text-soft);
  }

  .menu p {
    margin: 0;
    font-size: 13px;
    line-height: 1.4;
    color: var(--text-soft);
  }

  @media (max-width: 720px) {
    progress {
      width: 48px;
    }
  }
</style>
