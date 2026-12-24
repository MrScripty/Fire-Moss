<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import type { Point } from '../../lib/canvas/geometry';
  import { besidePin, BUBBLE_WIDTH } from '../../lib/comments/bubble';
  import { getWorkspace } from '../../lib/context';
  import { ownScroll } from '../../lib/scroll';

  /** Something small that belongs to a pin and stays beside it. On phones, at the bottom. */
  const {
    label,
    at,
    from = at.x,
    takeFocus = true,
    onClose,
    children,
  }: {
    label: string;
    at: Point;
    /** The left end of the area it is about. */
    from?: number;
    /** Not when what is inside takes the focus by itself. */
    takeFocus?: boolean;
    onClose: () => void;
    children: Snippet;
  } = $props();
  const { camera, comments } = getWorkspace();

  let bubble: HTMLElement;
  let height = $state(0);
  const place = $derived(
    besidePin(at, height, { width: camera.width - comments.besides, height: camera.height }, from),
  );

  onMount(() => {
    const before = document.activeElement;
    // Someone can be typing when another person shows them a comment.
    if (takeFocus) bubble.focus({ preventScroll: true });
    return () => {
      const inside =
        document.activeElement === document.body || bubble.contains(document.activeElement);
      if (inside && before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={bubble}
  class="panel bubble"
  role="dialog"
  aria-label={label}
  tabindex="-1"
  data-interactive
  bind:offsetHeight={height}
  style:--x="{place.x}px"
  style:--y="{place.y}px"
  style:--w="{BUBBLE_WIDTH}px"
  onkeydown={(event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  }}
  {@attach ownScroll(true)}
>
  {@render children()}
</div>

<style>
  .bubble {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--w);
    max-height: min(480px, calc(100% - 170px));
    padding: 12px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    pointer-events: auto;
    touch-action: pan-y;
    transform: translate(var(--x), var(--y));
    cursor: default;
  }

  .bubble:focus-visible {
    outline: none;
  }

  @media (max-width: 640px) {
    .bubble {
      z-index: 2;
      left: 8px;
      right: 8px;
      top: auto;
      bottom: 8px;
      width: auto;
      max-height: 50%;
      transform: none;
    }
  }
</style>
