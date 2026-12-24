<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import { MAX_NAME, type Moment } from '../../lib/history/moment';
  import { countWords, describe, timeOf } from '../../lib/history/words';
  import Icon from '../Icon.svelte';

  const { moment, onOpen }: { moment: Moment; onOpen: () => void } = $props();
  const { canEdit, history } = getWorkspace();

  let mode = $state<'look' | 'name' | 'delete'>('look');
  let name = $state('');
  let row: HTMLElement;

  const title = $derived(moment.name || describe(moment));
  const time = $derived(timeOf(moment.at));
  const about = $derived(
    [time, moment.name && moment.by && `by ${moment.by}`, countWords(moment.items, 'item')].filter(
      Boolean,
    ),
  );

  function rename(event: SubmitEvent) {
    event.preventDefault();
    if (name.trim()) history.rename(moment.id, name.trim());
    leave();
  }

  function leave() {
    mode = 'look';
    // The field that had the focus is gone.
    row.querySelector<HTMLElement>('button')?.focus();
  }

  const focus = (element: HTMLElement) => {
    element.focus();
    if (element instanceof HTMLInputElement) element.select();
  };
</script>

<!-- The rail joins the moments. A filled mark is one that somebody named. -->
<li bind:this={row} class={{ named: moment.name }}>
  {#if mode === 'name'}
    <form onsubmit={rename}>
      <input
        {@attach focus}
        bind:value={name}
        maxlength={MAX_NAME}
        aria-label="Name of this moment"
        autocomplete="off"
        onkeydown={(event) => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          leave();
        }}
      />
      <button class="button">Save</button>
    </form>
  {:else if mode === 'delete'}
    <div class="ask" role="group" aria-label="Delete {title}">
      <p>Delete this moment for everyone? The board itself stays as it is.</p>
      <button class="button" onclick={() => history.remove(moment.id)}>Delete</button>
      <button class="button" {@attach focus} onclick={leave}>Keep it</button>
    </div>
  {:else}
    <button
      class="look"
      onclick={onOpen}
      disabled={history.opening === moment.id}
      aria-label="Look at {title}, {about.join(', ')}"
    >
      <strong>{title}</strong>
      <span>{history.opening === moment.id ? 'Getting this moment' : about.join(', ')}</span>
    </button>
    {#if canEdit}
      <div class="actions">
        <button
          class="icon-button"
          aria-label="{moment.name ? 'Rename' : 'Name and keep'} {title}, {time}"
          title={moment.name ? 'Rename' : 'Name it, to keep it'}
          onclick={() => {
            name = moment.name;
            mode = 'name';
          }}
        >
          <Icon name="pen" size={16} />
        </button>
        <button
          class="icon-button"
          aria-label="Delete {title}, {time}"
          title="Delete"
          onclick={() => (mode = 'delete')}
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
    {/if}
  {/if}
</li>

<style>
  li {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 48px;
    padding-left: 22px;
  }

  li::before {
    content: '';
    position: absolute;
    left: 6px;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--line-strong);
  }

  li:first-child::before {
    top: 50%;
  }

  li:last-child::before {
    bottom: 50%;
  }

  li:only-child::before {
    content: none;
  }

  li::after {
    content: '';
    position: absolute;
    left: 2px;
    top: 50%;
    width: 9px;
    height: 9px;
    margin-top: -4.5px;
    border: 1.5px solid var(--line-strong);
    border-radius: 50%;
    background: var(--surface);
  }

  .named::after {
    left: 0;
    width: 13px;
    height: 13px;
    margin-top: -6.5px;
    border-color: var(--accent);
    background: var(--accent);
  }

  .look {
    flex: 1;
    display: grid;
    min-width: 0;
    border: 0;
    border-radius: 9px;
    padding: 5px 8px;
    background: none;
    text-align: left;
  }

  .look:hover:not(:disabled) {
    background: var(--hover);
  }

  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 450;
  }

  .named strong {
    font-weight: 600;
  }

  span {
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }

  .actions {
    display: flex;
  }

  .actions .icon-button {
    width: 30px;
    height: 30px;
    color: var(--text-soft);
  }

  form {
    flex: 1;
    display: flex;
    min-width: 0;
    gap: 6px;
    padding: 6px 0 6px 6px;
  }

  input {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    padding: 4px 9px;
    background: var(--sunken);
  }

  .button {
    height: 34px;
    padding: 0 12px;
  }

  .ask {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px;
  }

  p {
    width: 100%;
    margin: 0 0 2px;
    font-size: 14px;
  }
</style>
