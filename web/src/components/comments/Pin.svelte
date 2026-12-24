<script lang="ts">
  import Icon from '../Icon.svelte';

  /** Points with its lower left corner, and leaves what it is about in sight. */
  const {
    message,
    count,
    label,
    x,
    y,
    tucked = false,
    small = false,
    resolved = false,
    unread = false,
    chosen = false,
    onOpen,
    onPoint,
  }: {
    /** Whose comment it is. Left out for several at once. */
    message?: { name: string; color: string };
    count?: number;
    label: string;
    x: number;
    y: number;
    /** What it is about cannot be seen from here. */
    tucked?: boolean;
    /** On the line of a clip. */
    small?: boolean;
    resolved?: boolean;
    unread?: boolean;
    chosen?: boolean;
    /** Left out while the comment is still being written. */
    onOpen?: () => void;
    onPoint?: (on: boolean) => void;
  } = $props();

  const initial = $derived([...(message?.name ?? '')][0]?.toUpperCase());
</script>

<button
  class={['pin', { tucked, small, resolved, chosen, many: count }]}
  data-interactive
  style:transform="translate({x}px, {y}px)"
  style:--color={message?.color}
  aria-label={label}
  aria-expanded={chosen}
  disabled={!onOpen}
  onclick={onOpen}
  onpointerenter={() => onPoint?.(true)}
  onpointerleave={() => onPoint?.(false)}
  onfocus={() => onPoint?.(true)}
  onblur={() => onPoint?.(false)}
>
  <span class="drop">
    {#if resolved}
      <Icon name="check" size={small ? 10 : 14} />
    {:else if !small}
      {count ?? initial}
    {/if}
  </span>
  {#if unread}<span class="unread"></span>{/if}
</button>

<style>
  .pin {
    position: absolute;
    left: 0;
    top: 0;
    width: 26px;
    height: 26px;
    margin-top: -26px;
    border: 0;
    padding: 0;
    background: none;
    pointer-events: auto;
    touch-action: none;
  }

  .pin:disabled {
    opacity: 1;
  }

  .drop {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    border-radius: 50% 50% 50% 3px;
    background: var(--color);
    color: #fff;
    box-shadow:
      0 0 0 1.5px #fff,
      0 2px 6px 1px rgb(0 0 0 / 28%);
    font-size: 12px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    transform-origin: 0 100%;
    transition: scale 120ms;
  }

  .pin:is(:hover, :focus-visible) .drop,
  .chosen .drop {
    scale: 1.18;
  }

  .pin:focus-visible {
    outline: none;
  }

  .pin:focus-visible .drop {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }

  .many .drop {
    background: var(--surface);
    color: var(--text);
    box-shadow:
      0 0 0 1.5px var(--line-strong),
      0 2px 6px 1px rgb(0 0 0 / 28%);
  }

  .resolved .drop {
    background: var(--surface);
    color: var(--text-soft);
    box-shadow: 0 0 0 1.5px var(--line-strong);
  }

  /* Hollow: what it points at is behind something. */
  .tucked .drop {
    background: var(--surface);
    color: light-dark(var(--color, var(--text)), var(--text));
    box-shadow: none;
    border: 2px dashed
      light-dark(
        var(--color, var(--text-soft)),
        color-mix(in oklab, var(--color, var(--text-soft)), white 35%)
      );
  }

  .small {
    width: 24px;
    height: 24px;
    margin: -24px 0 0 -12px;
  }

  /* A short flag that stands on the line, over an area that is easy to hit. */
  .small .drop {
    position: absolute;
    left: 6px;
    bottom: 1px;
    width: 12px;
    height: 14px;
    border-radius: 6px 6px 6px 6px / 6px 6px 8px 8px;
    transform-origin: 50% 100%;
  }

  /* Dashes would fall apart at this size. */
  .small.tucked .drop {
    border-style: solid;
  }

  .unread {
    position: absolute;
    right: -4px;
    top: -4px;
    width: 11px;
    height: 11px;
    border: 2px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
  }

  .small .unread {
    right: 1px;
    top: 4px;
    width: 9px;
    height: 9px;
  }

  @media (pointer: coarse) {
    /* Room for a finger, without a larger pin. */
    .pin::before {
      content: '';
      position: absolute;
      inset: -8px;
    }
  }

  @media (forced-colors: active) {
    .drop {
      border: 1px solid;
    }
  }
</style>
