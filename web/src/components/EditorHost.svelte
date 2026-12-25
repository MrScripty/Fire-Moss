<script lang="ts">
  import { untrack } from 'svelte';
  import { isFileLike } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import { EDITORS } from '../lib/editors';
  import { messageOf } from '../lib/workspace.svelte';

  /** Shows the editor for one file. */
  const { id }: { id: string } = $props();
  const workspace = getWorkspace();

  const onClose = () => (workspace.editorFor = null);

  // Which editor it is stays as it is, whatever happens to the file.
  const loading = untrack(() => {
    const item = workspace.board.get(id);
    const load = item && isFileLike(item) ? EDITORS[item.type] : undefined;
    return load ? load() : Promise.reject(new Error('That file cannot be edited here'));
  });
  loading.catch((error: unknown) => {
    // For example when the site was updated since this page was opened.
    console.warn('The editor could not be loaded', error);
    workspace.notify(messageOf(error, 'The editor could not be loaded. Reload the page.'), 'error');
    onClose();
  });
</script>

{#await loading then { default: Editor }}
  <Editor {id} {onClose} />
{:catch}
  <!-- Closed above. -->
{/await}
