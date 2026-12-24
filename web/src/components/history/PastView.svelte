<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import type { Past } from '../../lib/history/past.svelte';
  import type { Difference } from '../../lib/history/restore';
  import { countWords, describe, whenWords } from '../../lib/history/words';
  import { messageOf } from '../../lib/workspace.svelte';
  import Icon from '../Icon.svelte';
  import PastStage from './PastStage.svelte';

  /**
   * The board at an earlier moment, over the open board. Being a dialog, it keeps
   * the pointer, the keyboard and pasted things away from the board under it.
   */
  const { past }: { past: Past } = $props();
  const { canEdit, history } = getWorkspace();

  let problem = $state('');
  let asking = $state(false);
  let busy = $state(false);

  const at = $derived(history.moments.findIndex(({ id }) => id === past.moment.id));
  const earlier = $derived(at < 0 ? undefined : history.moments[at + 1]);
  const later = $derived(at < 0 ? undefined : history.moments[at - 1]);
  const when = $derived(whenWords(past.moment.at, history.now));
  const counts = $derived.by(() => {
    const counts: Record<Difference, number> = { deleted: 0, changed: 0 };
    for (const difference of past.differences.values()) counts[difference] += 1;
    return counts;
  });
  const isSame = $derived(past.differences.size + past.added.size === 0);
  const picked = $derived(past.selection.size);

  // Whatever was asked or went wrong was about the moment before.
  $effect(() => {
    void past;
    asking = false;
    problem = '';
  });

  async function attempt(action: () => Promise<void>) {
    problem = '';
    busy = true;
    try {
      await action();
    } catch (error) {
      problem = messageOf(error, 'That did not work');
    } finally {
      busy = false;
    }
  }

  const show = (dialog: HTMLDialogElement) => dialog.showModal();
</script>

<dialog
  aria-labelledby="past-title"
  aria-describedby="past-note"
  {@attach show}
  oncancel={(event) => {
    // Escape first takes back what was picked or asked.
    if (!asking && picked === 0) return;
    event.preventDefault();
    if (asking) asking = false;
    else past.selection.clear();
  }}
  onclose={() => history.close()}
>
  {#key past}
    <PastStage {past} canPick={canEdit} />
  {/key}

  <header class="panel">
    <button
      class="icon-button"
      aria-label="Earlier moment"
      title="Earlier moment"
      disabled={!earlier || busy}
      onclick={() => earlier && void attempt(() => history.open(earlier))}
    >
      <Icon name="previous" />
    </button>
    <div class="what">
      <h2 id="past-title">You are looking at the board {when}</h2>
      <p id="past-note">{past.moment.name || describe(past.moment)}. Nothing changes for others.</p>
    </div>
    <button
      class="icon-button"
      aria-label="Later moment"
      title="Later moment"
      disabled={!later || busy}
      onclick={() => later && void attempt(() => history.open(later))}
    >
      <Icon name="next" />
    </button>
    <button class="button" onclick={() => history.close()}>Back to the board</button>
  </header>

  <footer class="panel">
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
    <div class="since" role="group" aria-label="What happened since">
      {#if isSame}
        <span class="same">The board is still the same</span>
      {/if}
      {#each ['deleted', 'changed'] as const as difference (difference)}
        {#if counts[difference] > 0}
          <button
            class="key {difference}"
            disabled={!canEdit}
            title={canEdit ? 'Pick these' : undefined}
            onclick={() => past.pick(difference)}
          >
            <i></i>{counts[difference]}
            {difference} since
          </button>
        {/if}
      {/each}
      {#if past.added.size > 0}
        <span class="key added"><i></i>{past.added.size} added since</span>
      {/if}
    </div>

    {#if canEdit}
      {#if asking}
        <p class="ask">
          The board goes back to this moment for everyone. As it is now, it is kept in the history,
          and comments stay.
        </p>
        <div class="actions">
          <button
            class="button primary"
            disabled={busy}
            {@attach (element) => element.focus()}
            onclick={() => void attempt(() => history.bringBack(true))}
          >
            {busy ? 'Bringing back' : 'Bring it all back'}
          </button>
          <button class="button" onclick={() => (asking = false)}>Cancel</button>
        </div>
      {:else if picked > 0}
        <div class="actions">
          <button
            class="button primary"
            disabled={busy}
            onclick={() => void attempt(() => history.bringBack(false))}
          >
            {busy ? 'Bringing back' : `Bring back ${countWords(picked, 'item')}`}
          </button>
          <button class="button" onclick={() => past.selection.clear()}>Pick nothing</button>
        </div>
      {:else}
        <div class="actions">
          <span class="hint">Click items to bring back only those</span>
          <button
            class="button"
            disabled={past.differences.size + past.added.size === 0}
            onclick={() => (asking = true)}
          >
            Bring back the whole board
          </button>
        </div>
      {/if}
    {/if}
  </footer>
  <p class="visually-hidden" role="status">
    {picked > 0 ? `${countWords(picked, 'item')} picked` : ''}
  </p>
</dialog>

<style>
  dialog {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    border: 0;
    padding: 0;
    background: var(--canvas);
    color: var(--text);
    overflow: hidden;
  }

  /* A frame around everything says that this is not the open board. */
  dialog::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 4px solid var(--accent);
    pointer-events: none;
  }

  header,
  footer {
    position: absolute;
    left: 50%;
    display: flex;
    align-items: center;
    transform: translateX(-50%);
  }

  header {
    top: 16px;
    gap: 6px;
    width: max-content;
    max-width: calc(100vw - 32px);
    padding: 6px;
  }

  .what {
    min-width: 0;
    padding: 0 6px;
  }

  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
  }

  header p {
    margin: 0;
    font-size: 13.5px;
    color: var(--text-soft);
  }

  header .button {
    margin-left: 8px;
  }

  footer {
    bottom: 20px;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px 18px;
    width: max-content;
    max-width: min(960px, calc(100vw - 32px));
    padding: 8px 8px 8px 14px;
  }

  .since,
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .key {
    display: flex;
    align-items: center;
    gap: 7px;
    border: 0;
    border-radius: 7px;
    padding: 5px 8px;
    background: none;
    font-size: 14px;
    opacity: 1;
  }

  button.key:hover:not(:disabled) {
    background: var(--hover);
  }

  /* The same edges as around the items. */
  .key i {
    width: 16px;
    height: 12px;
    border: 2px solid;
    border-radius: 3px;
  }

  .deleted i {
    border-color: var(--ember);
  }

  .changed i {
    border-style: dashed;
    border-color: var(--accent);
  }

  .added i {
    border-style: dotted;
    border-color: var(--text-soft);
  }

  .hint,
  .same {
    font-size: 14px;
    color: var(--text-soft);
  }

  .hint {
    margin-right: 6px;
  }

  .ask,
  .problem {
    width: 100%;
    margin: 0;
    padding: 2px 4px;
    font-size: 14px;
    text-wrap: pretty;
  }

  .problem {
    color: var(--ember);
  }

  @media (max-width: 640px) {
    header {
      flex-wrap: wrap;
      justify-content: space-between;
      width: calc(100vw - 32px);
    }

    .what {
      flex: 1;
      text-align: center;
    }

    header .button {
      width: 100%;
      margin: 0;
    }

    .hint {
      width: 100%;
      margin: 0;
      text-align: center;
    }

    .actions,
    .since {
      justify-content: center;
    }

    footer {
      padding: 10px;
    }
  }
</style>
