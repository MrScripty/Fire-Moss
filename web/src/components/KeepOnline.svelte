<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import {
    KeeperError,
    RELEASES,
    answerTo,
    keepOnline,
    savedAddress,
    type Answer,
  } from '../lib/keeper/api';
  import { keptBy, keptState } from '../lib/keeper/presence';
  import { savedRelayUrl } from '../lib/net/settings';
  import { checkAddress } from '../lib/pumas/api';
  import { boardUrl } from '../lib/route';
  import { messageOf } from '../lib/workspace.svelte';

  const workspace = getWorkspace();
  const { people, canEdit } = workspace;
  const keepers = $derived(people.keeping);

  /** How often to look whether the person agreed in the app. */
  const LOOK_MS = 1500;

  let step = $state<'idle' | 'sending' | Answer>('idle');
  let missing = $state(false);
  let problem = $state('');
  let address = $state(savedAddress());
  let looking: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(looking));

  async function keep(event: SubmitEvent) {
    event.preventDefault();
    clearTimeout(looking);
    problem = '';
    step = 'sending';
    try {
      const at = checkAddress(address);
      // One that can edit, whichever is shown: nobody takes a board from a viewer.
      const link = boardUrl(workspace.session.invite(true));
      const board = { link, title: workspace.title, relay: savedRelayUrl() || null };
      const asked = await keepOnline(at, board);
      missing = false;
      address = at;
      step = asked.state;
      if (asked.state === 'asked') look(at, asked.request);
    } catch (error) {
      fail(error);
    }
  }

  function look(at: string, request: string) {
    looking = setTimeout(async () => {
      try {
        step = await answerTo(at, request);
        if (step === 'asked') look(at, request);
      } catch (error) {
        fail(error);
      }
    }, LOOK_MS);
  }

  function fail(error: unknown) {
    step = 'idle';
    missing = error instanceof KeeperError && error.missing;
    problem = messageOf(error, 'The board could not be handed over');
  }
</script>

<section aria-labelledby="keep-title">
  <h3 id="keep-title">Keep this board online</h3>
  {#if keepers.length > 0}
    <p role="status">
      <strong>Kept online by {keptBy(keepers)}.</strong>
      {keptState(keepers)}
    </p>
  {:else}
    <p>
      The link only works while someone who can edit has the board open. Fire Moss Keeper is a small
      app that stays in the board for you, on a computer that is always on.
    </p>
  {/if}

  {#if canEdit}
    <form onsubmit={keep}>
      {#if missing}
        <div class="missing">
          <p role="alert">{problem}</p>
          <p>
            <a href={RELEASES} target="_blank" rel="noreferrer">Get Fire Moss Keeper</a>, start it
            on this computer, and try again. You can also paste the invite link into a keeper that
            runs on another computer.
          </p>
          <label class="field">
            <span>Address of the app</span>
            <input bind:value={address} spellcheck="false" autocomplete="off" />
          </label>
        </div>
      {:else if problem}
        <p class="problem" role="alert">{problem}</p>
      {/if}
      {#if step === 'asked'}
        <p role="status">
          Agree in the app to finish.
          <a href={`${address}/`} target="_blank" rel="noreferrer">Open Fire Moss Keeper</a>
        </p>
      {:else if step === 'refused'}
        <p role="status">This was declined in the app.</p>
      {:else if step === 'kept' && keepers.length === 0}
        <p role="status">The app has the board now, and is joining it.</p>
      {/if}
      {#if step !== 'asked' && step !== 'kept'}
        <button class="button" disabled={!workspace.online || step === 'sending'}>
          {#if step === 'sending'}
            Handing over
          {:else if missing}
            Try again
          {:else if keepers.length > 0}
            Keep it online on this computer too
          {:else}
            Keep online
          {/if}
        </button>
      {/if}
    </form>
  {/if}
</section>

<style>
  section {
    margin-top: 22px;
    border-top: 1px solid var(--line);
    padding-top: 18px;
  }

  h3 {
    margin: 0 0 4px;
    font-size: 15px;
    font-weight: 600;
  }

  p {
    margin: 0 0 12px;
    font-size: 14px;
  }

  strong {
    font-weight: 550;
    color: var(--text);
  }

  a {
    color: var(--accent);
  }

  .missing {
    margin-bottom: 14px;
  }

  .problem,
  .missing [role='alert'] {
    color: var(--ember);
  }
</style>
