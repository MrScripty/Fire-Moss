<script lang="ts">
  import { fontOf, LINE_HEIGHT, textSize } from '../../../lib/editors/image/draw';
  import type { Editing } from '../../../lib/editors/image/editing.svelte';
  import { angleSeen } from '../../../lib/editors/image/frame';
  import type { TextMark } from '../../../lib/editors/image/marks';

  /** Writes on the picture itself, with the letters where they will be. */
  const { editing, text }: { editing: Editing; text: TextMark } = $props();
  // svelte-ignore state_referenced_locally
  const { view } = editing;

  const at = $derived(view.fromPicture(text));
  const size = $derived(text.size * view.scale);

  function onkeydown(event: KeyboardEvent) {
    // Letters are not shortcuts here.
    event.stopPropagation();
    const done =
      event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey));
    if (!done) return;
    event.preventDefault();
    editing.finishWriting();
  }

  const begin = (field: HTMLTextAreaElement) => {
    field.focus({ preventScroll: true });
    field.select();
  };
</script>

<textarea
  aria-label="Text on the picture"
  spellcheck="false"
  value={text.text}
  style:left="{at.x}px"
  style:top="{at.y}px"
  style:width="{text.w * view.scale}px"
  style:height="{text.h * view.scale}px"
  style:transform="translate(-50%, -50%) rotate({angleSeen(editing.frame, text.angle)}deg)"
  style:font={fontOf(size)}
  style:line-height={LINE_HEIGHT}
  style:padding="0 {size * 0.1}px"
  style:color={text.color}
  oninput={({ currentTarget: { value } }) =>
    (editing.writing = { ...text, text: value, ...textSize(value, text.size) })}
  onpointerdown={(event) => event.stopPropagation()}
  onblur={() => editing.finishWriting()}
  {onkeydown}
  {@attach begin}></textarea>

<style>
  textarea {
    position: absolute;
    margin: 0;
    border: 0;
    border-radius: 2px;
    background: none;
    outline: 1.5px dashed #fff;
    outline-offset: 3px;
    box-shadow: 0 0 0 5.5px rgb(0 0 0 / 28%);
    overflow: hidden;
    resize: none;
    white-space: pre;
    user-select: text;
  }

  textarea:focus-visible {
    outline: 1.5px dashed #fff;
    outline-offset: 3px;
  }
</style>
