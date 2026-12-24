<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import type { Moment } from '../../lib/history/moment';
  import { MAX_NAME } from '../../lib/history/moment';
  import { dayOf } from '../../lib/history/words';
  import { messageOf } from '../../lib/workspace.svelte';
  import Icon from '../Icon.svelte';
  import MomentEntry from './MomentEntry.svelte';

  /** The board's earlier moments, the newest first. */
  const workspace = getWorkspace();
  const { history } = workspace;

  let name = $state('');
  let saving = $state(false);
  let problem = $state('');

  const days = $derived.by(() => {
    const days: { day: string; moments: Moment[] }[] = [];
    for (const moment of history.moments) {
      const day = dayOf(moment.at, history.now);
      const last = days.at(-1);
      if (last?.day === day) last.moments.push(moment);
      else days.push({ day, moments: [moment] });
    }
    return days;
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    saving = true;
    problem = '';
    try {
      await history.save(name.trim());
      name = '';
    } catch (error) {
      problem = messageOf(error, 'This moment could not be saved');
    } finally {
      saving = false;
    }
  }

  async function open(moment: Moment) {
    problem = '';
    try {
      await history.open(moment);
    } catch (error) {
      problem = messageOf(error, 'This moment could not be opened');
    }
  }
</script>

<aside class="panel" aria-labelledby="history-title">
  <header>
    <h2 id="history-title">Board history</h2>
    <button class="icon-button" aria-label="Close" onclick={() => (history.panel = false)}>
      <Icon name="close" />
    </button>
  </header>

  {#if workspace.canEdit}
    <form onsubmit={save}>
      <label class="field">
        <span>Save the board as it is now</span>
        <input
          bind:value={name}
          maxlength={MAX_NAME}
          placeholder="Before the client call"
          autocomplete="off"
          required
        />
      </label>
      <button class="button" disabled={saving}>{saving ? 'Saving' : 'Save'}</button>
    </form>
  {/if}

  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  {#if history.problem}
    <p class="problem">Moments are not being kept at the moment. {history.problem}.</p>
  {/if}

  {#if days.length > 0}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="days" role="region" aria-label="Earlier moments" tabindex="0">
      {#each days as { day, moments } (day)}
        <h3>{day}</h3>
        <ol>
          {#each moments as moment (moment.id)}
            <MomentEntry {moment} onOpen={() => void open(moment)} />
          {/each}
        </ol>
      {/each}
    </div>
  {:else}
    <p>
      Nothing is kept yet. While people work, the board is kept every ten minutes, and you can look
      at how it was{workspace.canEdit ? ' and bring things back' : ''}.
    </p>
  {/if}
</aside>

<style>
  aside {
    position: absolute;
    right: 16px;
    top: 80px;
    display: flex;
    flex-direction: column;
    width: min(340px, calc(100vw - 32px));
    max-height: calc(100% - 170px);
    padding: 14px 16px;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 -8px 6px 0;
  }

  h2 {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
  }

  form {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 8px;
  }

  form .button {
    height: 40px;
  }

  p {
    margin: 14px 2px 4px;
    color: var(--text-soft);
  }

  .problem {
    font-size: 14px;
    color: var(--ember);
  }

  .days {
    flex: 1;
    min-height: 0;
    margin: 10px -8px 0;
    padding: 0 8px;
    overflow-y: auto;
    scrollbar-width: thin;
  }

  h3 {
    margin: 8px 0 2px;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text-soft);
  }

  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  @media (max-width: 640px) {
    aside {
      top: 128px;
      max-height: calc(100% - 270px);
    }
  }
</style>
