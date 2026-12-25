<script lang="ts">
  /** A line to drag along, filled from where nothing changes. */
  const {
    label,
    value,
    min = -100,
    max = 100,
    step = 1,
    rest = 0,
    unit = '',
    onInput,
    onDone,
  }: {
    label: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    /** The value that a click on the number goes back to, if there is a usual one. */
    rest?: number | null;
    unit?: string;
    onInput: (value: number) => void;
    /** After each time that it was moved. */
    onDone: () => void;
  } = $props();

  const id = $props.id();
  const shown = $derived(
    `${value > 0 && min < 0 ? '+' : ''}${Number(value.toFixed(1))}${unit}`.replace('-', '−'),
  );
  const start = $derived(rest ?? min);
  const part = (at: number) => (at - min) / (max - min);
</script>

<div class="slider">
  <label for={id}>{label}</label>
  {#if rest === null}
    <span class="value still">{shown}</span>
  {:else}
    <button
      class="value"
      aria-label="Set {label.toLowerCase()} back to {rest}{unit}"
      title="Back to {rest}{unit}"
      disabled={value === rest}
      onclick={() => {
        onInput(rest);
        onDone();
      }}
    >
      {shown}
    </button>
  {/if}
  <input
    {id}
    type="range"
    {min}
    {max}
    {step}
    {value}
    aria-valuetext={shown}
    style:--low={part(Math.min(value, start))}
    style:--high={part(Math.max(value, start))}
    style:--rest={part(start)}
    oninput={(event) => onInput(event.currentTarget.valueAsNumber)}
    onchange={onDone}
  />
</div>

<style>
  .slider {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
  }

  label {
    font-size: 14px;
  }

  .value {
    margin-right: -6px;
    border: 0;
    border-radius: 6px;
    padding: 1px 6px;
    background: none;
    font-size: 13.5px;
    font-variant-numeric: tabular-nums;
  }

  .still,
  .value:disabled {
    opacity: 1;
    color: var(--text-soft);
  }

  .value:hover:enabled {
    background: var(--hover);
  }

  input {
    --from: calc(var(--low) * 100%);
    --to: calc(var(--high) * 100%);
    --track: linear-gradient(
      to right,
      var(--line-strong) var(--from),
      var(--accent) var(--from) var(--to),
      var(--line-strong) var(--to)
    );
    --tick: linear-gradient(var(--line-strong), var(--line-strong));
    grid-column: 1 / -1;
    width: 100%;
    height: 26px;
    margin: 0;
    appearance: none;
    /* The middle of the thumb stops 9 pixels before the ends, so the line does as well. */
    background:
      var(--track) center / calc(100% - 18px) 3px no-repeat,
      var(--tick) calc(var(--rest) * (100% - 16px) + 8px) center / 2px 11px no-repeat;
    cursor: pointer;
  }

  input::-webkit-slider-thumb {
    width: 18px;
    height: 18px;
    appearance: none;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    background: light-dark(#ffffff, #d9e0dd);
    box-shadow: var(--card-shadow);
  }

  input::-moz-range-thumb {
    box-sizing: border-box;
    width: 18px;
    height: 18px;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    background: light-dark(#ffffff, #d9e0dd);
    box-shadow: var(--card-shadow);
  }

  input:focus-visible {
    outline: none;
  }

  input:focus-visible::-webkit-slider-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  input:focus-visible::-moz-range-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
