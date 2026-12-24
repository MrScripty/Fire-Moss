<!-- Lets people link files and folders on their computer, and shows what is linked. -->
<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import { formatBytes, formatWhen } from '../../lib/format';
  import { canFollow } from '../../lib/linked/browser';
  import type { SkipReason, Skipped } from '../../lib/linked/files';
  import type { Link } from '../../lib/linked/link.svelte';
  import type { Choice } from '../../lib/linked/linked.svelte';
  import { messageOf } from '../../lib/workspace.svelte';

  const workspace = getWorkspace();
  const { canEdit, linked, people } = workspace;
  const links = $derived([...linked.links.values()].filter(({ state }) => state !== 'ended'));
  const others = $derived(
    [...people.others.values()].flatMap(({ user, linked = [] }) =>
      linked.map((each) => ({ ...each, by: user.name })),
    ),
  );
  /** A folder that waits for the person to say what to add. */
  let choice = $state.raw<Choice | null>(null);
  let problem = $state('');

  const REASONS: Record<SkipReason, string> = {
    hidden: 'hidden',
    temporary: 'temporary or a backup',
    large: 'larger than 100 MB',
    folder: 'a folder inside the folder',
    'too-many': 'more than 100 files',
  };

  async function attempt(action: () => Promise<void>) {
    problem = '';
    try {
      await action();
    } catch (error) {
      problem = messageOf(error, 'That could not be linked');
    }
  }

  const pick = (kind: 'file' | 'folder') =>
    attempt(async () => {
      const picked = await linked.pick(kind);
      if (!picked) return;
      // Choosing a file is adding it. A folder may hold more than people think.
      if (kind === 'file' || picked.listing.files.length === 0) await linked.link(picked, 'now');
      else choice = picked;
    });

  const link = (from: 'now' | 'next') =>
    attempt(async () => {
      const chosen = choice;
      choice = null;
      if (chosen) await linked.link(chosen, from);
    });

  const files = (count: number) => (count === 1 ? '1 file' : `${count} files`);

  function status(each: Link): string {
    switch (each.state) {
      case 'starting':
        return 'Looking for changes';
      case 'asking':
        return 'Your browser wants you to allow reading it again';
      case 'elsewhere':
        return 'Kept up to date by another tab with this board';
      case 'unreachable':
        return `This ${each.kind} cannot be reached. It is tried again every few seconds.`;
      default: {
        const kept =
          each.kind === 'file'
            ? 'Kept up to date'
            : `${files(each.count - each.problems.size)} kept up to date`;
        return each.latest
          ? `${kept}. Last: ${each.kind === 'file' ? '' : `${each.latest.name}, `}${formatWhen(each.latest.at)}`
          : kept;
      }
    }
  }
</script>

{#snippet leftOut(skipped: Skipped[])}
  {#if skipped.length > 0}
    <details>
      <summary>{files(skipped.length).replace('file', 'item')} left out</summary>
      <ul class="skipped">
        {#each skipped as { name, reason } (name)}<li>{name}: {REASONS[reason]}</li>{/each}
      </ul>
    </details>
  {/if}
{/snippet}

<!-- Someone who may only look has none of their own. -->
{#if canEdit || others.length > 0}
  <section aria-labelledby="linked-title">
    <h3 id="linked-title">Linked from your computer</h3>
    {#if !canEdit}
      <p>When a program saves one of these files, everyone on the board gets the new version.</p>
    {:else if canFollow()}
      <p>
        When a program saves a linked file, everyone on the board gets the new version. Fire Moss
        only reads, and only while this board is open here. A linked file with the name of one on
        the board becomes its next version.
      </p>
    {:else}
      <p>
        In Chrome and Edge on a computer, the board can keep up with a file or folder and add a new
        version whenever a program saves. This browser does not offer that. You can still drop new
        versions on the board.
      </p>
    {/if}

    {#if links.length > 0 || others.length > 0}
      <ul class="links">
        {#each links as each (each.id)}
          <li>
            <div class="about">
              <span class="name">{each.name}</span>
              <span class="state" role="status">{status(each)}</span>
              {#each each.problems as [name, words] (name)}
                <span class="problem">{words}</span>
              {/each}
              {#if each.kind === 'folder' && each.unreadable.length > 0}
                <span class="problem">Cannot be read right now: {each.unreadable.join(', ')}</span>
              {/if}
              {@render leftOut(each.skipped)}
            </div>
            {#if each.state === 'asking'}
              <button class="button primary" onclick={() => void linked.continue()}>Allow</button>
            {/if}
            <button
              class="button"
              aria-label="Stop linking {each.name}"
              title="What is on the board stays there"
              onclick={() => void linked.stop(each)}
            >
              Stop
            </button>
          </li>
        {/each}
        {#each others as { name, kind, by }, index (index)}
          <li>
            <div class="about">
              <span class="name">{name}</span>
              <span class="state">{kind === 'file' ? 'File' : 'Folder'} linked by {by}</span>
            </div>
          </li>
        {/each}
      </ul>
    {/if}

    {#if choice}
      <div class="choice" role="group" aria-label="Link {choice.handle.name}">
        <p>
          <strong>{choice.handle.name}</strong> has {files(choice.listing.files.length)},
          {formatBytes(choice.bytes)}. Everyone on the board can open what is added.
        </p>
        {@render leftOut(choice.listing.skipped)}
        <div class="actions">
          <button class="button primary" onclick={() => void link('now')}>
            Add {files(choice.listing.files.length)} and keep up
          </button>
          <button class="button" onclick={() => void link('next')}>
            Only what is saved from now on
          </button>
          <button class="button" onclick={() => (choice = null)}>Cancel</button>
        </div>
      </div>
    {:else if canEdit && canFollow()}
      <div class="actions">
        <button class="button" onclick={() => void pick('folder')}>Link a folder</button>
        <button class="button" onclick={() => void pick('file')}>Link a file</button>
      </div>
    {/if}
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  </section>
{/if}

<style>
  section {
    display: grid;
    gap: 10px;
    margin: 0 0 18px;
    padding-top: 16px;
    border-top: 1px solid var(--line);
  }

  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  p {
    margin: 0;
    font-size: 14px;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .links {
    display: grid;
    gap: 10px;
    max-height: 260px;
    overflow-y: auto;
  }

  .links > li {
    display: flex;
    align-items: start;
    gap: 6px;
  }

  .about {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
    font-size: 13px;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 15px;
    font-weight: 550;
  }

  .state,
  details {
    font-size: 13px;
    color: var(--text-soft);
  }

  summary {
    cursor: pointer;
  }

  .skipped {
    max-height: 120px;
    margin-top: 4px;
    overflow-y: auto;
    overflow-wrap: anywhere;
  }

  .problem {
    color: var(--ember);
  }

  .choice {
    display: grid;
    gap: 10px;
    padding: 12px;
    border-radius: 10px;
    background: var(--hover);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
