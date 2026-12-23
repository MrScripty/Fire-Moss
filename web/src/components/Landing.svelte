<script lang="ts">
  import { untrack } from 'svelte';
  import { COLORS } from '../lib/board/presence.svelte';
  import { inviteFromText } from '../lib/route';
  import {
    forgetBoard,
    loadProfile,
    recentBoards,
    saveProfile,
    type Profile,
  } from '../lib/storage';
  import Icon from './Icon.svelte';
  import Moss from './Moss.svelte';

  export type Request =
    { kind: 'create' } | { kind: 'join'; invite: string } | { kind: 'restore'; file: File };

  const {
    invite,
    error,
    busy,
    onOpen,
  }: {
    /** Set when the page was opened through an invite link. */
    invite: string | null;
    error: string;
    busy: boolean;
    onOpen: (request: Request, profile: Profile) => void;
  } = $props();

  const saved = loadProfile();
  let name = $state(saved?.name ?? '');
  let link = $state('');
  let boards = $state(recentBoards());
  let joining = $state(untrack(() => invite !== null));
  let picker = $state<HTMLInputElement>()!;

  function open(request: Request) {
    const profile = {
      name: name.trim() || 'Guest',
      color: saved?.color ?? COLORS[Math.floor(Math.random() * COLORS.length)]!,
    };
    saveProfile(profile);
    onOpen(request, profile);
  }

  function forget(room: string) {
    forgetBoard(room);
    boards = recentBoards();
  }

  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
</script>

<svelte:head>
  <title>Fire Moss</title>
</svelte:head>

<div class="landing">
  <main>
    <h1>Fire Moss</h1>
    <p class="lead">
      An endless board that people edit together: write, draw, talk, and drop in pictures, 3D models
      and sound. It connects your browsers to each other. No account, and no copy on a server.
    </p>

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}

    <form
      onsubmit={(event) => {
        event.preventDefault();
        open(joining && invite ? { kind: 'join', invite } : { kind: 'create' });
      }}
    >
      <label class="field">
        <span>Your name</span>
        <input
          bind:value={name}
          maxlength="40"
          autocomplete="nickname"
          placeholder="Shown next to your cursor"
        />
      </label>
      <button class="button primary" disabled={busy}>
        {#if busy}
          Opening the board
        {:else}
          {joining ? 'Join the board' : 'Start a new board'}
        {/if}
      </button>
    </form>

    {#if joining}
      <button class="link" onclick={() => (joining = false)}>Start a new board instead</button>
    {:else}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          if (link.trim()) open({ kind: 'join', invite: inviteFromText(link) });
        }}
      >
        <label class="field">
          <span>Have an invite link?</span>
          <input bind:value={link} placeholder="Paste it here" />
        </label>
        <button class="button" disabled={busy || !link.trim()}>Join the board</button>
      </form>

      {#if boards.length > 0}
        <section aria-labelledby="recent">
          <h2 id="recent">Boards on this device</h2>
          <ul>
            {#each boards as board (board.room)}
              <li>
                <button
                  class="board"
                  disabled={busy}
                  onclick={() => open({ kind: 'join', invite: board.invite })}
                >
                  <strong>{board.title || 'Untitled board'}</strong>
                  <span>Opened {dates.format(board.openedAt)}</span>
                </button>
                <button
                  class="icon-button"
                  aria-label="Remove {board.title || 'Untitled board'} from this list"
                  title="Remove from this list"
                  onclick={() => forget(board.room)}
                >
                  <Icon name="close" size={16} />
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      <button class="link" onclick={() => picker.click()}>Open a saved copy</button>
      <input
        bind:this={picker}
        type="file"
        accept=".firemoss"
        hidden
        aria-label="Saved board"
        onchange={() => {
          const file = picker.files?.[0];
          picker.value = '';
          if (file) open({ kind: 'restore', file });
        }}
      />
    {/if}
  </main>
  <div class="moss"><Moss /></div>
</div>

<style>
  .landing {
    position: relative;
    display: grid;
    grid-template-rows: 1fr auto;
    height: 100%;
    overflow: hidden auto;
  }

  main {
    position: relative;
    z-index: 1;
    max-width: 640px;
    padding: clamp(28px, 8vh, 88px) 24px 32px clamp(24px, 9vw, 140px);
    box-sizing: content-box;
  }

  h1 {
    margin: 0;
    font-size: clamp(3.4rem, 9vw, 6.4rem);
    font-weight: 780;
    font-stretch: 78%;
    line-height: 0.92;
    letter-spacing: -0.01em;
    color: var(--seta);
  }

  .lead {
    max-width: 34em;
    margin: 20px 0 32px;
    font-size: 1.2rem;
    line-height: 1.45;
  }

  .error {
    padding: 10px 14px;
    border-left: 4px solid var(--seta);
    background: var(--lichen);
  }

  form {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 10px;
    max-width: 500px;
    margin-bottom: 20px;
  }

  form .button {
    height: 42px;
    min-width: 168px;
  }

  form input {
    height: 42px;
  }

  .link {
    border: 0;
    padding: 4px 0;
    background: none;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  h2 {
    margin: 28px 0 8px;
    font-size: 1rem;
  }

  ul {
    max-width: 500px;
    max-height: 230px;
    margin: 0 0 14px;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    border-top: 1px solid var(--stone-dot);
  }

  .board {
    display: flex;
    flex: 1;
    justify-content: space-between;
    gap: 16px;
    min-width: 0;
    padding: 10px 4px;
    border: 0;
    background: none;
    text-align: left;
  }

  .board:hover strong {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .board strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .board span {
    flex: none;
    font-size: 14px;
    color: var(--ink-soft);
  }

  .moss {
    height: clamp(170px, 34vh, 400px);
    pointer-events: none;
  }

  @media (max-width: 560px) {
    form {
      grid-template-columns: 1fr;
    }
  }
</style>
