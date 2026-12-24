<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { getWorkspace } from '../lib/context';
  import { messageOf, type Absent } from '../lib/workspace.svelte';

  /** Asks before the link is replaced, which is also how someone is removed. */
  const { onDone }: { onDone: () => void } = $props();
  const workspace = getWorkspace();
  let dialog: HTMLDialogElement;
  let removed = $state<{ peer: string; name: string } | null>(null);
  let absent = $state.raw<Absent[]>([]);
  const welcome = new SvelteSet<string>();
  let problem = $state('');
  const { keepers } = workspace.people;
  /** Those that keep the board online now and are to go on. */
  const keeping = new SvelteSet<string>();

  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const action = $derived(removed ? `Remove ${removed.name}` : 'Replace the link');

  export function open(peer?: string) {
    const name = peer && workspace.people.others.get(peer)?.user.name;
    removed = peer && name ? { peer, name } : null;
    absent = workspace.absent();
    // Nobody by default: the same person may have been here from another device.
    welcome.clear();
    // Whoever is removed may be the one who runs it, so then it takes a decision.
    keeping.clear();
    if (!removed) for (const id of keepers.keys()) keeping.add(id);
    problem = '';
    dialog.showModal();
  }

  function replace() {
    try {
      workspace.replaceLink(removed ? [removed.peer] : [], [...welcome, ...keeping]);
    } catch (error) {
      problem = messageOf(error, 'The link could not be replaced');
      return;
    }
    dialog.close();
    onDone();
  }
</script>

<dialog bind:this={dialog} class="panel" aria-labelledby="replace-title">
  <h2 id="replace-title">{action}?</h2>
  <p>
    Every link to this board that was sent so far stops working. {removed
      ? 'Everyone else who is here'
      : 'Everyone who is here'} gets the new one by themselves and can carry on.
  </p>
  {#if removed}
    <p>
      {removed.name} keeps what is on the board now, but gets nothing that is added or changed later.
    </p>
  {/if}

  {#if keepers.size > 0}
    <fieldset>
      <legend>Which computers may go on keeping it online?</legend>
      <p>
        Whoever runs one gets the new link with it.
        {#if removed}Tick only those that do not belong to {removed.name}.{/if}
      </p>
      <div class="list">
        {#each keepers as [id, { name }] (id)}
          <label>
            <input
              type="checkbox"
              checked={keeping.has(id)}
              onchange={(event) =>
                event.currentTarget.checked ? keeping.add(id) : keeping.delete(id)}
            />
            <span class="name">{name}</span>
          </label>
        {/each}
      </div>
    </fieldset>
  {/if}

  {#if absent.length > 0}
    <fieldset>
      <legend>Who may come back?</legend>
      <p>
        These people are away. Those you tick get the new link when they return. The others need to
        ask for it.
      </p>
      <div class="list">
        {#each absent as { id, name, seenAt } (id)}
          <label>
            <input
              type="checkbox"
              checked={welcome.has(id)}
              onchange={(event) =>
                event.currentTarget.checked ? welcome.add(id) : welcome.delete(id)}
            />
            <span class="name">{name ?? 'Someone without a name'}</span>
            {#if seenAt}<span class="seen">{dates.format(seenAt)}</span>{/if}
          </label>
        {/each}
      </div>
    </fieldset>
  {/if}

  <p class="note">A board has no owner. Anyone who can edit can do this, including to you.</p>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <div class="actions">
    <button class="button danger" onclick={replace}>{action}</button>
    <button class="button" onclick={() => dialog.close()}>Cancel</button>
  </div>
</dialog>

<style>
  h2 {
    overflow-wrap: anywhere;
  }

  p {
    margin-bottom: 12px;
  }

  fieldset {
    margin: 4px 0 16px;
    padding: 0;
    border: 0;
  }

  fieldset p {
    margin: 4px 0 8px;
    font-size: 14px;
  }

  .list {
    max-height: 200px;
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: 10px;
  }

  label {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    cursor: pointer;
  }

  label + label {
    border-top: 1px solid var(--line);
  }

  label:hover {
    background: var(--hover);
  }

  input {
    flex: none;
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .seen {
    font-size: 13.5px;
    color: var(--text-soft);
  }

  .note {
    font-size: 14px;
  }

  .problem {
    color: var(--ember);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 18px;
  }

  .danger {
    max-width: 100%;
    overflow: hidden;
    border-color: transparent;
    background: var(--ember);
    color: var(--on-ember);
  }

  .danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--ember) 88%, var(--text));
  }
</style>
