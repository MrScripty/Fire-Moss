<!-- Lets a file on the board follow one on this person's computer. -->
<script lang="ts">
  import type { FileLike } from '../../lib/board/items';
  import { getWorkspace } from '../../lib/context';
  import { canFollow } from '../../lib/linked/browser';
  import { messageOf } from '../../lib/workspace.svelte';

  const { item, onProblem }: { item: FileLike; onProblem: (words: string) => void } = $props();
  const { linked } = getWorkspace();
  const link = $derived(linked.of(item.id));

  async function follow() {
    onProblem('');
    try {
      const picked = await linked.pick('file');
      if (picked) await linked.link(picked, 'now', item.id);
    } catch (error) {
      onProblem(messageOf(error, 'That could not be linked'));
    }
  }
</script>

{#if link}
  <p>
    {link.state === 'on' ? 'Kept up to date from' : 'Linked, but not up to date, with'}
    {link.kind === 'folder' ? 'the folder' : ''} <strong>{link.name}</strong> on your computer.
    <button
      class="link"
      title="The versions on the board stay"
      onclick={() => void linked.stop(link)}
    >
      Stop linking {link.name}
    </button>
  </p>
{:else if canFollow()}
  <button
    class="button"
    title="Adds a new version whenever a program saves the file"
    onclick={() => void follow()}
  >
    Link to a file on your computer
  </button>
{/if}

<style>
  p {
    margin: 0;
    padding: 0 6px;
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .link {
    border: 0;
    padding: 0;
    background: none;
    font-weight: 550;
    text-align: left;
    color: var(--accent);
  }

  .link:hover {
    text-decoration: underline;
  }
</style>
