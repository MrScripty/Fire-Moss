<script lang="ts">
  import { defaultKeymap, indentWithTab } from '@codemirror/commands';
  import { markdown, markdownKeymap } from '@codemirror/lang-markdown';
  import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
  import { Compartment, EditorState } from '@codemirror/state';
  import { EditorView, keymap, placeholder } from '@codemirror/view';
  import { tags } from '@lezer/highlight';
  import { untrack } from 'svelte';
  import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
  import type * as Y from 'yjs';
  import { getWorkspace } from '../lib/context';
  import { applyFormat } from '../lib/markdown/format';

  /** Also mounted read-only while others type, to show their text cursors. */
  const {
    text,
    editable,
    label,
    hint,
    isMarkdown = false,
    onHeight,
  }: {
    text: Y.Text;
    editable: boolean;
    label: string;
    hint: string;
    isMarkdown?: boolean;
    onHeight: (height: number) => void;
  } = $props();

  const workspace = getWorkspace();
  let host: HTMLElement;
  let view: EditorView | undefined;
  const access = new Compartment();

  const look = HighlightStyle.define([
    { tag: tags.heading, fontWeight: '600' },
    { tag: tags.strong, fontWeight: '600' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
    { tag: [tags.link, tags.url], color: 'var(--accent)' },
    { tag: [tags.processingInstruction, tags.meta], color: 'var(--text-soft)' },
  ]);

  function accessFor(canEdit: boolean) {
    return [EditorView.editable.of(canEdit), EditorState.readOnly.of(!canEdit)];
  }

  function shortcut(key: string, format: 'bold' | 'italic') {
    return {
      key,
      run: (target: EditorView) => {
        applyFormat(target, format);
        return true;
      },
    };
  }

  $effect(() => {
    const ytext = text;
    const formatting = isMarkdown
      ? [
          keymap.of([shortcut('Mod-b', 'bold'), shortcut('Mod-i', 'italic'), ...markdownKeymap]),
          markdown(),
          syntaxHighlighting(look),
        ]
      : [];
    const created = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          formatting,
          keymap.of([...yUndoManagerKeymap, ...defaultKeymap, indentWithTab]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          placeholder(hint),
          access.of(accessFor(untrack(() => editable))),
          yCollab(ytext, workspace.people.awareness, { undoManager: workspace.board.undo }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && editable) onHeight(update.view.contentHeight);
          }),
        ],
      }),
    });
    view = created;
    return () => {
      view = undefined;
      created.destroy();
      workspace.people.awareness.setLocalStateField('cursor', null);
    };
  });

  $effect(() => {
    view?.dispatch({ effects: access.reconfigure(accessFor(editable)) });
    if (!editable || !view) return;
    const current = view;
    current.focus();
    current.dispatch({ selection: { anchor: current.state.doc.length } });
    if (!isMarkdown) return;
    const format = (kind: Parameters<typeof applyFormat>[1]) => applyFormat(current, kind);
    workspace.formatter = format;
    return () => {
      if (workspace.formatter === format) workspace.formatter = null;
    };
  });
</script>

<div class="editor" bind:this={host}></div>

<style>
  .editor {
    height: 100%;
  }

  .editor :global(.cm-editor) {
    height: 100%;
    outline: none;
  }

  .editor :global(.cm-scroller) {
    font: inherit;
    line-height: inherit;
  }

  .editor :global(.cm-content) {
    padding: 0;
    caret-color: var(--accent);
  }

  .editor :global(.cm-placeholder) {
    color: var(--text-soft);
  }

  .editor :global(.cm-line) {
    padding: 0;
  }

  .editor :global(.cm-ySelectionInfo) {
    opacity: 1;
    padding: 1px 5px;
    border-radius: 4px 4px 4px 0;
    font-family: inherit;
    font-size: 11px;
  }
</style>
