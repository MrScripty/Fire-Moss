<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import { boardUrl } from '../lib/route';

  const workspace = getWorkspace();
  let dialog: HTMLDialogElement;
  let shown = $state(false);
  /** Has our address only once we are online, so it is made again then. */
  const link = $derived.by(() => {
    void workspace.online;
    return shown ? boardUrl(workspace.session.invite()) : '';
  });
  let copied = $state(false);

  export function open() {
    copied = false;
    shown = true;
    dialog.showModal();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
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
  <p>
    Anyone with this link can open and edit the board. Someone who has it open needs to be online
    for a new person to receive its contents.
  </p>
  <label class="field">
    <span>Invite link</span>
    <input readonly value={link} onfocus={(event) => event.currentTarget.select()} />
  </label>
  <div class="actions">
    <button class="button primary" disabled={!workspace.online} onclick={copy}>
      {#if !workspace.online}Connecting{:else}{copied ? 'Link copied' : 'Copy link'}{/if}
    </button>
    <button class="button" onclick={() => dialog.close()}>Close</button>
  </div>
</dialog>

<style>
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 18px;
  }
</style>
