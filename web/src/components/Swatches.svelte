<script lang="ts">
  import type { Tone } from '../lib/board/items';
  import { inkColor } from './ink';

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
    style:--color={tone ? null : inkColor(value)}
    aria-label={label}
    title={label}
    aria-pressed={chosen === value}
    onclick={() => onChoose(value)}
  ></button>
{/each}

<style>
  .swatch {
    position: relative;
    width: 28px;
    height: 36px;
    flex: none;
    border: 0;
    border-radius: 9px;
    background: none;
  }

  .swatch::after {
    content: '';
    position: absolute;
    left: 4px;
    top: 8px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--color);
    box-shadow: inset 0 0 0 1px light-dark(rgb(20 34 30 / 18%), rgb(255 255 255 / 22%));
  }

  .swatch:hover::after {
    transform: scale(1.12);
  }

  .swatch[aria-pressed='true']::after {
    box-shadow:
      inset 0 0 0 1px light-dark(rgb(20 34 30 / 18%), rgb(255 255 255 / 22%)),
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent);
  }

  /* The edges, because the fills are too faint to tell apart at this size. */
  .paper {
    --color: var(--tone-paper);
  }
  .moss {
    --color: var(--tone-moss-edge);
  }
  .ember {
    --color: var(--tone-ember-edge);
  }
  .sky {
    --color: var(--tone-sky-edge);
  }
  .sun {
    --color: var(--tone-sun-edge);
  }
  .clear {
    --color: linear-gradient(135deg, transparent 46%, var(--text-soft) 46% 54%, transparent 54%);
  }
</style>
