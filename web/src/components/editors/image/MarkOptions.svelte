<script lang="ts">
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { textSize } from '../../../lib/editors/image/draw';
  import { angleOnPicture, angleSeen } from '../../../lib/editors/image/frame';
  import {
    isBoxMark,
    markName,
    scaled,
    thickened,
    type Mark,
  } from '../../../lib/editors/image/marks';
  import Icon from '../../Icon.svelte';
  import Slider from './Slider.svelte';

  /** What can be changed about the mark that is chosen. */
  const { editing, mark }: { editing: Editing; mark: Mark } = $props();

  const at = $derived(editing.edit.marks.indexOf(mark));
  const done = () => editing.settle();
  /** The size of whatever it is, in percent of the picture. */
  const size = $derived(
    (isBoxMark(mark)
      ? Math.max(mark.w, mark.h)
      : 'from' in mark
        ? Math.hypot(mark.to.x - mark.from.x, mark.to.y - mark.from.y)
        : 0) /
      editing.unit /
      10,
  );
  const width = $derived('size' in mark && mark.kind !== 'text' ? mark.size / editing.unit : null);

  function setWidth(thousandths: number) {
    if (!('size' in mark) || mark.kind === 'text') return;
    const wide = thousandths * editing.unit;
    const next = 'points' in mark ? thickened(mark, wide) : { ...mark, size: wide };
    editing.changeMark(next, `width ${mark.id}`);
  }
</script>

<fieldset>
  <legend class="chosen">{markName(mark)}</legend>
  {#if mark.kind === 'text'}
    <textarea
      rows="2"
      aria-label="Words"
      value={mark.text}
      oninput={({ currentTarget: { value } }) => {
        if (value.trim()) {
          const words = { ...mark, text: value, ...textSize(value, mark.size) };
          editing.changeMark(words, `words ${mark.id}`);
        }
      }}
      onchange={done}></textarea>
  {/if}
  {#if width !== null}
    <Slider
      label="Thickness"
      min={0.5}
      max={mark.kind === 'highlighter' ? 60 : 30}
      step={0.5}
      rest={mark.kind === 'highlighter' ? 20 : 4}
      value={width}
      onInput={setWidth}
      onDone={done}
    />
  {/if}
  {#if size > 0}
    <Slider
      label="Size"
      min={1}
      max={100}
      rest={null}
      unit="%"
      value={Math.max(1, Math.round(size))}
      onInput={(value) => editing.changeMark(scaled(mark, value / size), `size ${mark.id}`)}
      onDone={done}
    />
  {/if}
  {#if isBoxMark(mark)}
    <Slider
      label="Turn"
      min={-180}
      max={180}
      unit="°"
      value={Math.round(angleSeen(editing.frame, mark.angle))}
      onInput={(seen) =>
        editing.changeMark(
          { ...mark, angle: angleOnPicture(editing.frame, seen) },
          `turn ${mark.id}`,
        )}
      onDone={done}
    />
  {/if}
  {#if mark.kind === 'picture'}
    <Slider
      label="Opacity"
      min={5}
      max={100}
      rest={100}
      unit="%"
      value={Math.round(mark.opacity * 100)}
      onInput={(value) =>
        editing.changeMark({ ...mark, opacity: value / 100 }, `opacity ${mark.id}`)}
      onDone={done}
    />
  {/if}
  <div class="actions">
    <button
      class="chip icon"
      aria-label="Move up"
      title="Above the next one"
      disabled={at === editing.edit.marks.length - 1}
      onclick={() => editing.restack(mark.id, 1)}
    >
      <Icon name="front" />
    </button>
    <button
      class="chip icon"
      aria-label="Move down"
      title="Below the one under it"
      disabled={at === 0}
      onclick={() => editing.restack(mark.id, -1)}
    >
      <Icon name="back" />
    </button>
    <button class="chip delete" title="Delete" onclick={() => editing.remove(mark.id)}>
      <Icon name="trash" size={18} /> Delete
    </button>
  </div>
</fieldset>

<style>
  .chosen {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  textarea {
    width: 100%;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    padding: 7px 10px;
    background: var(--sunken);
    resize: vertical;
  }

  .actions {
    display: flex;
    gap: 6px;
  }

  .actions .icon {
    width: 44px;
  }

  .delete {
    flex: 1;
  }
</style>
