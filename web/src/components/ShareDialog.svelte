<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import { boardUrl } from '../lib/route';
  import KeepOnline from './KeepOnline.svelte';
  import ReplaceLinkDialog from './ReplaceLinkDialog.svelte';

  const workspace = getWorkspace();
  const { canEdit, people } = workspace;
  let dialog: HTMLDialogElement;
  let replacing = $state<ReplaceLinkDialog>()!;
  let shown = $state(false);
  let kind = $state<'edit' | 'look'>(canEdit ? 'edit' : 'look');
  /**
   * Has our address only once we are online, so it is made again then, and
   * after the link was replaced. The same goes for a keeper, which is who will
   * answer when everyone has left.
   */
  const link = $derived.by(() => {
    void [workspace.online, workspace.bare, people.keepers.size];
    return shown ? boardUrl(workspace.session.invite(kind === 'edit')) : '';
  });
  /** The link that was copied, so that the button is right about another one. */
  let copied = $state('');

  export function open() {
    copied = '';
    shown = true;
    dialog.showModal();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      copied = link;
    } catch {
      workspace.notify('Copying was blocked. Select the link and copy it yourself.', 'error');
    }
  }
</script>

<dialog
  bind:this={dialog}
  class="panel"
  aria-labelledby="share-title"
  onclose={() => (shown = false)}
>
  <h2 id="share-title">Invite people</h2>
  {#if canEdit}
    <fieldset class="segments">
      <legend class="visually-hidden">What people with the link can do</legend>
      <label><input type="radio" value="edit" bind:group={kind} />Can edit</label>
      <label><input type="radio" value="look" bind:group={kind} />Can only look</label>
    </fieldset>
  {/if}
  <p>
    {#if kind === 'edit'}
      Anyone with this link can change the board, invite others and remove people.
    {:else}
      Anyone with this link can see the board, save its files and join the voice chat, but not
      change anything.
    {/if}
    {#if people.keeping.length === 0}
      Someone who can edit needs to have the board open for a new person to receive its contents.
    {/if}
  </p>
  <label class="field">
    <span>Invite link</span>
    <input readonly value={link} onfocus={(event) => event.currentTarget.select()} />
  </label>
  <div class="actions">
    <button class="button primary" disabled={!workspace.online} onclick={copy}>
      {#if !workspace.online}Connecting{:else}{copied && copied === link
          ? 'Link copied'
          : 'Copy link'}{/if}
    </button>
    <button class="button" onclick={() => dialog.close()}>Close</button>
  </div>

  {#if canEdit}
    <section aria-labelledby="access-title">
      <h3 id="access-title">Who is here</h3>
      {#if people.others.size > 0}
        <ul>
          {#each people.others as [peer, person] (peer)}
            <li>
              <span class="dot" style:background={person.user.color}></span>
              <span class="name">{person.user.name}</span>
              <span class="role">{person.canEdit ? 'Can edit' : 'Can only look'}</span>
              <button
                class="button"
                aria-label="Remove {person.user.name}"
                onclick={() => replacing.open(peer)}
              >
                Remove
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="replace">
        <p>Did the link reach someone it should not have?</p>
        <button class="button" onclick={() => replacing.open()}>Replace the link</button>
      </div>
    </section>
  {/if}
  {#if shown && (canEdit || people.keeping.length > 0)}<KeepOnline />{/if}
</dialog>

{#if canEdit}
  <ReplaceLinkDialog bind:this={replacing} onDone={() => dialog.close()} />
{/if}

<style>
  .segments {
    margin: 12px 0;
  }

  .actions {
    display: flex;
    gap: 8px;
    margin-top: 18px;
  }

  section {
    margin: 22px -24px -24px;
    padding: 18px 24px 20px;
    border-top: 1px solid var(--line);
  }

  h3 {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 550;
  }

  ul {
    max-height: 210px;
    margin: 0 0 12px;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 0;
  }

  .dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .role {
    font-size: 13.5px;
    color: var(--text-soft);
  }

  li .button {
    height: 30px;
    padding: 0 11px;
  }

  .replace {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .replace p {
    margin: 0;
    font-size: 14px;
  }
</style>
