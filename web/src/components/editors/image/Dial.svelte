<script lang="ts">
  import { clamp, MAX_TILT } from '../../../lib/editors/image/frame';

  /** A scale that slides under a mark, as finer steps than a slider allows are needed here. */
  const {
    value,
    onInput,
    onHold,
  }: {
    /** In degrees. */
    value: number;
    onInput: (value: number) => void;
    /** When it is taken hold of, and when it is let go. */
    onHold: (held: boolean) => void;
  } = $props();

  /** Pixels for each degree. */
  const SPACE = 9;
  /** Level is what people look for, so it holds on a little. */
  const CATCH = 0.4;
  let drag: { x: number; from: number } | null = null;

  const shown = $derived(value.toFixed(1).replace('-', '−'));
  const set = (degrees: number) =>
    onInput(clamp(Math.round(degrees * 10) / 10, -MAX_TILT, MAX_TILT));

  const STEPS: Record<string, number> = {
    ArrowLeft: -0.1,
    ArrowDown: -0.1,
    ArrowRight: 0.1,
    ArrowUp: 0.1,
    PageDown: -1,
    PageUp: 1,
  };

  function onkeydown(event: KeyboardEvent) {
    const step = STEPS[event.key];
    if (step === undefined && event.key !== 'Home') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onHold(true);
    if (step === undefined) set(0);
    else set(value + step * (event.shiftKey ? 5 : 1));
  }

  function release() {
    if (!drag) return;
    drag = null;
    onHold(false);
  }
</script>

<div
  class="dial"
  role="slider"
  tabindex="0"
  aria-label="Straighten"
  aria-valuemin={-MAX_TILT}
  aria-valuemax={MAX_TILT}
  aria-valuenow={value}
  aria-valuetext="{shown} degrees"
  title="Drag to straighten. Double-click for level."
  style:--shift="{-value * SPACE}px"
  style:--space="{SPACE}px"
  onpointerdown={(event) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, from: value };
    onHold(true);
  }}
  onpointermove={(event) => {
    if (!drag) return;
    const degrees = drag.from - (event.clientX - drag.x) / SPACE;
    set(Math.abs(degrees) < CATCH ? 0 : degrees);
  }}
  onpointerup={release}
  onpointercancel={release}
  ondblclick={() => {
    set(0);
    onHold(false);
  }}
  {onkeydown}
  onkeyup={() => onHold(false)}
>
  <div class="scale">
    {#each { length: (MAX_TILT / 5) * 2 + 1 }, index (index)}
      {const degrees = index * 5 - MAX_TILT}
      <span class={{ level: degrees === 0 }} style:--at={degrees}>{Math.abs(degrees)}</span>
    {/each}
  </div>
  <output class={{ level: value === 0 }}>{shown}°</output>
</div>

<style>
  .dial {
    position: relative;
    height: 62px;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--sunken);
    cursor: ew-resize;
    touch-action: none;
    user-select: none;
  }

  .dial::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 24px;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--accent);
  }

  .scale {
    position: absolute;
    inset: 0;
    translate: var(--shift);
  }

  /* One line for each degree, as wide as the scale, with the one for level in the middle. */
  .scale::before {
    content: '';
    position: absolute;
    left: calc(50% - 45 * var(--space));
    bottom: 0;
    width: calc(90 * var(--space) + 1px);
    height: 9px;
    background: repeating-linear-gradient(
      to right,
      var(--line-strong) 0 1px,
      transparent 1px var(--space)
    );
  }

  .scale span {
    position: absolute;
    left: calc(50% + var(--at) * var(--space));
    bottom: 0;
    width: 30px;
    height: 34px;
    margin-left: -15px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    line-height: 16px;
    text-align: center;
    color: var(--text-soft);
  }

  .scale span::after {
    content: '';
    position: absolute;
    left: 15px;
    bottom: 0;
    width: 1px;
    height: 15px;
    background: var(--text-soft);
  }

  output {
    position: absolute;
    left: 50%;
    top: 5px;
    translate: -50%;
    font-size: 13.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 18px;
    color: var(--accent);
  }

  output.level {
    color: var(--text-soft);
  }

  @media (forced-colors: active) {
    .dial::after {
      background: Highlight;
    }
  }
</style>
