<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import { savedRelayUrl, saveRelayUrl } from '../lib/net/settings';
  import type { Backdrop } from '../lib/board/backdrop';
  import { COLORS } from '../lib/board/presence.svelte';
  import { fileName, saveBlob } from '../lib/save';
  import { saveProfile } from '../lib/storage';
  import { messageOf } from '../lib/workspace.svelte';
  import { effects } from '../lib/effects/effects.svelte';
  import { motion } from '../lib/motion.svelte';
  import { theme } from '../lib/theme.svelte';
  import BackdropPicker from './BackdropPicker.svelte';
  import EffectsPicker from './EffectsPicker.svelte';
  import ThemePicker from './ThemePicker.svelte';

  const workspace = getWorkspace();
  let dialog: HTMLDialogElement;
  let name = $state('');
  let color = $state('');
  /** Chosen here and not saved yet. Until then the picker shows what is on the screen. */
  let picked = $state<Backdrop | null>(null);
  let relay = $state('');
  let relayError = $state('');
  let saving = $state(false);
  /** The theme, motion and effects change at once, to be seen, and back if the changes are not saved. */
  let themeBefore = theme.current;
  let motionBefore = motion.chosen;
  let effectsBefore = effects.chosen;

  export function open() {
    ({ name, color } = workspace.profile);
    picked = null;
    relay = savedRelayUrl();
    relayError = '';
    themeBefore = theme.current;
    motionBefore = motion.chosen;
    effectsBefore = effects.chosen;
    dialog.showModal();
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const previous = savedRelayUrl();
    try {
      saveRelayUrl(relay);
    } catch (error) {
      relayError = messageOf(error, 'Enter a full address, like https://relay.example.org');
      return;
    }
    const profile = { name: name.trim() || workspace.profile.name, color };
    saveProfile(profile);
    workspace.setProfile(profile);
    if (picked && picked !== workspace.scenery) workspace.chooseBackdrop(picked);
    themeBefore = theme.current;
    motionBefore = motion.chosen;
    effectsBefore = effects.chosen;
    dialog.close();
    if (savedRelayUrl() !== previous) {
      workspace.notify('Reload the page to connect through the new relay');
    }
  }

  async function saveCopy() {
    saving = true;
    try {
      const { file, missing } = await workspace.backup();
      saveBlob(file, `${fileName(workspace.title) || 'board'}.firemoss`);
      if (missing > 0) {
        workspace.notify(`${missing} files had not loaded yet and are not in the copy`, 'error');
      }
    } catch (error) {
      workspace.notify(messageOf(error, 'Could not save a copy'), 'error');
    } finally {
      saving = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  class="panel"
  aria-labelledby="menu-title"
  onclose={() => {
    theme.current = themeBefore;
    motion.chosen = motionBefore;
    effects.chosen = effectsBefore;
  }}
>
  <form onsubmit={save}>
    <h2 id="menu-title">Board settings</h2>

    <label class="field">
      <span>Your name</span>
      <input bind:value={name} maxlength="40" autocomplete="nickname" />
    </label>
    <fieldset class="colors">
      <legend>Your colour</legend>
      {#each COLORS as option, index (option)}
        <label class="swatch" style:background={option}>
          <input type="radio" name="color" value={option} bind:group={color} />
          <span class="visually-hidden">Colour {index + 1}</span>
        </label>
      {/each}
    </fieldset>

    <ThemePicker />
    <BackdropPicker
      bind:chosen={() => picked ?? workspace.scenery, (kind) => (picked = kind)}
      holiday={workspace.holiday}
      canChoose={workspace.canEdit}
    />
    <EffectsPicker />

    <div class="field">
      <span>Backup</span>
      <p>The board is stored in the browsers of the people who opened it, and nowhere else.</p>
      <button type="button" class="button" onclick={saveCopy} disabled={saving}>
        {saving ? 'Saving a copy' : 'Save a copy'}
      </button>
    </div>

    <details>
      <summary>Connection</summary>
      <label class="field">
        <span>Relay address</span>
        <input
          bind:value={relay}
          placeholder="Public iroh relays"
          inputmode="url"
          aria-describedby="relay-help"
          aria-invalid={relayError !== ''}
        />
      </label>
      <p id="relay-help" class={{ error: relayError }}>
        {relayError ||
          'Relays pass along encrypted traffic they cannot read. Leave this empty unless you run your own.'}
      </p>
    </details>

    <div class="actions">
      <button class="button primary">Save changes</button>
      <button type="button" class="button" onclick={() => dialog.close()}>Cancel</button>
    </div>
  </form>
</dialog>

<style>
  form {
    display: grid;
    gap: 18px;
  }

  h2 {
    margin: 0;
  }

  p {
    margin: 0;
    font-size: 14px;
  }

  .field .button {
    justify-self: start;
  }

  .colors {
    display: flex;
    gap: 8px;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 6px;
  }

  .swatch {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    cursor: pointer;
  }

  .swatch input {
    position: absolute;
    opacity: 0;
  }

  .swatch:has(:checked) {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--text);
  }

  .swatch:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 6px;
  }

  summary {
    font-size: 14px;
    font-weight: 550;
    cursor: pointer;
  }

  details .field {
    margin: 10px 0 6px;
  }

  .error {
    color: var(--ember);
  }

  /* Stays in view when the window is too short for all settings. */
  .actions {
    position: sticky;
    bottom: -24px;
    display: flex;
    gap: 8px;
    margin: 0 -24px -24px;
    padding: 14px 24px 24px;
    background: var(--surface);
  }
</style>
