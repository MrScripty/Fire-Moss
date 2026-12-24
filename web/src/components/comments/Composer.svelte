<script lang="ts">
  import { onMount } from 'svelte';
  import { MAX_TEXT } from '../../lib/comments/thread';

  /** Where a comment, a reply or a change is written. */
  const {
    label,
    hint,
    action,
    text: initial = '',
    focus = false,
    onSend,
    onInput,
    onCancel,
  }: {
    label: string;
    hint: string;
    action: string;
    text?: string;
    focus?: boolean;
    /** Returns whether the words went out, or must stay to be tried again. */
    onSend: (text: string) => boolean;
    onInput?: (text: string) => void;
    onCancel?: () => void;
  } = $props();

  // Only the start: from then on the field has its own text.
  // svelte-ignore state_referenced_locally
  let text = $state(initial);
  let field: HTMLTextAreaElement;
  /** Without a Shift key, Enter has to stay a new line. */
  const touch = matchMedia('(pointer: coarse)').matches;

  onMount(() => {
    if (focus) field.focus({ preventScroll: true });
  });

  function send() {
    if (!onSend(text)) return;
    text = '';
    onInput?.('');
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey && (!touch || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      send();
    } else if (event.key === 'Escape' && onCancel) {
      event.stopPropagation();
      onCancel();
    }
  }
</script>

<form
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <textarea
    bind:this={field}
    bind:value={text}
    rows="1"
    maxlength={MAX_TEXT}
    aria-label={label}
    placeholder={hint}
    title={touch ? null : 'Enter sends it, Shift+Enter starts a new line'}
    oninput={() => onInput?.(text)}
    {onkeydown}></textarea>
  {#if text.trim() || onCancel}
    <div class="actions">
      {#if onCancel}
        <button type="button" class="button" onclick={onCancel}>Cancel</button>
      {/if}
      <button class="button primary" disabled={!text.trim()}>{action}</button>
    </div>
  {/if}
</form>

<style>
  form {
    display: grid;
    gap: 8px;
  }

  textarea {
    width: 100%;
    max-height: 160px;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    padding: 7px 10px;
    resize: none;
    background: var(--sunken);
    /* Smaller letters would make phones zoom in. */
    font-size: 16px;
    line-height: 1.4;
    field-sizing: content;
  }

  @media (pointer: fine) {
    textarea {
      font-size: 14.5px;
    }
  }

  textarea:focus-visible {
    border-color: var(--accent);
    outline-width: 1px;
    outline-offset: 0;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .button {
    height: 32px;
  }
</style>
