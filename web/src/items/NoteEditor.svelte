<script lang="ts">
  import { defaultKeymap, indentWithTab } from '@codemirror/commands';
  import { Compartment, EditorState } from '@codemirror/state';
  import { EditorView, keymap, placeholder } from '@codemirror/view';
  import { untrack } from 'svelte';
  import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
  import type * as Y from 'yjs';
  import { getWorkspace } from '../lib/context';

  /** Also mounted read-only while others type, to show their text cursors. */
  const {
    text,
    editable,
    onHeight,
  }: { text: Y.Text; editable: boolean; onHeight: (height: number) => void } = $props();

  const workspace = getWorkspace();
  let host: HTMLElement;
  let view: EditorView | undefined;
  const access = new Compartment();

  function accessFor(canEdit: boolean) {
    return [EditorView.editable.of(canEdit), EditorState.readOnly.of(!canEdit)];
  }

  $effect(() => {
    const ytext = text;
    const created = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          keymap.of([...yUndoManagerKeymap, ...defaultKeymap, indentWithTab]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Note text' }),
          placeholder('Write something'),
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
    if (editable && view) {
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    }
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
    caret-color: var(--seta);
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
