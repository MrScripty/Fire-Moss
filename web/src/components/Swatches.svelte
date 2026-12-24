<script lang="ts">
  import type { Tone } from '../lib/board/items';

  /** A row of colours, either inks or the paler backgrounds. */
  const {
    options,
    chosen,
    onChoose,
  }: {
    options: readonly { label: string; value: string; tone?: Tone }[];
    /** Null when the selected items do not agree. */
    chosen: string | null;
    onChoose: (value: string) => void;
  } = $props();
</script>

{#each options as { label, value, tone } (value)}
  <button
    class={['swatch', tone]}
    style:background={tone ? null : value}
    aria-label={label}
    title={label}
    aria-pressed={chosen === value}
    onclick={() => onChoose(value)}
  ></button>
{/each}

<style>
  .swatch {
    width: 26px;
    height: 26px;
    margin: 6px 4px;
    flex: none;
    border: 1.5px solid rgb(23 37 28 / 25%);
    border-radius: 50%;
  }

  .swatch[aria-pressed='true'] {
    box-shadow:
      0 0 0 2px var(--lichen),
      0 0 0 4px var(--ink);
  }

  .paper {
    background: var(--tone-paper);
  }
  .moss {
    background: var(--tone-moss);
  }
  .ember {
    background: var(--tone-ember);
  }
  .sky {
    background: var(--tone-sky);
  }
  .sun {
    background: var(--tone-sun);
  }
  .clear {
    background: linear-gradient(135deg, #fff 46%, var(--seta) 46% 54%, #fff 54%);
  }
</style>
