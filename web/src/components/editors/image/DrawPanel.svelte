<script lang="ts">
  import type { Editing, Tool } from '../../../lib/editors/image/editing.svelte';
  import { MARK_NAMES } from '../../../lib/editors/image/marks';
  import Icon, { type IconName } from '../../Icon.svelte';
  import MarkOptions from './MarkOptions.svelte';
  import Slider from './Slider.svelte';
  import { TOOL_KEYS } from './tools';

  const { editing }: { editing: Editing } = $props();

  const TOOLS: { tool: Tool; name: string; icon: IconName }[] = [
    { tool: 'select', name: 'Choose and move', icon: 'select' },
    { tool: 'pen', name: 'Pen', icon: 'pen' },
    { tool: 'highlighter', name: 'Highlighter', icon: 'highlighter' },
    { tool: 'text', name: 'Text', icon: 'letters' },
    { tool: 'arrow', name: MARK_NAMES.arrow, icon: 'arrow' },
    { tool: 'line', name: MARK_NAMES.line, icon: 'line' },
    { tool: 'box', name: MARK_NAMES.box, icon: 'rectangle' },
    { tool: 'ellipse', name: MARK_NAMES.ellipse, icon: 'ellipse' },
    { tool: 'cover', name: 'Cover something up', icon: 'cover' },
  ];
  const COLORS = [
    { name: 'Red', color: '#d8283c' },
    { name: 'Orange', color: '#ee7b1c' },
    { name: 'Yellow', color: '#ffd52e' },
    { name: 'Green', color: '#2f9e5b' },
    { name: 'Blue', color: '#1d72d2' },
    { name: 'Black', color: '#16191a' },
    { name: 'White', color: '#ffffff' },
  ];

  const mark = $derived(editing.chosen);
  const color = $derived(mark && 'color' in mark ? mark.color : editing.color);
  const known = $derived(COLORS.some((one) => one.color === color));
  const covering = $derived((mark?.kind ?? editing.tool) === 'cover');
  const colored = $derived(mark ? 'color' in mark : editing.tool !== 'select');

  function paint(next: string, during: string | null = null) {
    editing.color = next;
    if (mark && 'color' in mark) editing.changeMark({ ...mark, color: next }, during);
  }
</script>

<fieldset>
  <legend class="visually-hidden">Tools</legend>
  <div class="tools">
    {#each TOOLS as { tool, name, icon } (tool)}
      <button
        class="icon-button"
        aria-label={name}
        aria-keyshortcuts={TOOL_KEYS[tool].toUpperCase()}
        title="{name} ({TOOL_KEYS[tool].toUpperCase()})"
        aria-pressed={editing.tool === tool}
        onclick={() => editing.pickTool(tool)}
      >
        <Icon name={icon} />
      </button>
    {/each}
  </div>
</fieldset>

{#if covering}
  <p class="hint">
    Nothing under a cover gets into the saved picture. The picture from before stays among its
    versions, where others can still see it.
  </p>
{/if}

{#if colored}
  <fieldset>
    <legend>Colour</legend>
    <div class="colors">
      {#each COLORS as { name, color: value } (value)}
        <button
          class="color"
          style:--color={value}
          aria-label={name}
          title={name}
          aria-pressed={color === value}
          onclick={() => paint(value)}
        ></button>
      {/each}
      <label class={['color', 'other', { chosen: !known }]} title="Another colour">
        <input
          type="color"
          aria-label="Another colour"
          value={color}
          oninput={(event) => paint(event.currentTarget.value, 'color')}
          onchange={() => editing.settle()}
        />
      </label>
    </div>
  </fieldset>
{/if}

{#if mark}
  <MarkOptions {editing} {mark} />
{:else if editing.tool === 'select'}
  <p class="hint">
    {editing.edit.marks.length > 0
      ? 'Click something that you drew to move or change it.'
      : 'There is nothing on the picture yet.'}
  </p>
{:else if editing.tool !== 'cover'}
  <fieldset>
    <legend class="visually-hidden">Next one</legend>
    <Slider
      label={editing.tool === 'text' ? 'Letters' : 'Thickness'}
      min={1}
      max={20}
      step={0.5}
      rest={4}
      value={editing.thickness}
      onInput={(value) => (editing.thickness = value)}
      onDone={() => {}}
    />
  </fieldset>
{/if}

<style>
  .tools {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 4px;
  }

  .tools .icon-button {
    width: 100%;
    height: 40px;
  }

  .colors {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    margin: 0 -4px;
  }

  .color {
    position: relative;
    width: 30px;
    height: 32px;
    border: 0;
    border-radius: 9px;
    padding: 0;
    background: none;
    cursor: pointer;
  }

  .color::after {
    content: '';
    position: absolute;
    inset: 5px 4px;
    border-radius: 50%;
    background: var(--color);
    box-shadow: inset 0 0 0 1px light-dark(rgb(20 34 30 / 18%), rgb(255 255 255 / 22%));
  }

  .color[aria-pressed='true']::after,
  .other.chosen::after {
    box-shadow:
      inset 0 0 0 1px light-dark(rgb(20 34 30 / 18%), rgb(255 255 255 / 22%)),
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent);
  }

  .other {
    --color: conic-gradient(#e2574c, #e3b341, #57ab5a, #3ba7c4, #5b6ee1, #b45fc9, #e2574c);
  }

  .other input {
    position: absolute;
    inset: 0;
    opacity: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
  }

  .other:focus-within {
    outline: 2px solid var(--accent);
  }

  @media (max-width: 760px) {
    .tools {
      display: flex;
      justify-content: space-between;
      gap: 0;
    }

    .tools .icon-button {
      flex: 1;
      max-width: 44px;
    }
  }
</style>
