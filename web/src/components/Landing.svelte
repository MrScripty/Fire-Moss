<script lang="ts">
  import { untrack } from 'svelte';
  import { COLORS } from '../lib/board/presence.svelte';
  import { areaFromText, inviteFromText } from '../lib/route';
  import {
    forgetBoard,
    loadProfile,
    recentBoards,
    saveProfile,
    type Profile,
  } from '../lib/storage';
  import Icon from './Icon.svelte';
  import Moss from './Moss.svelte';
  import ThemePicker from './ThemePicker.svelte';

  export type Request =
    | { kind: 'create' }
    | { kind: 'join'; invite: string; area?: string | null }
    | { kind: 'restore'; file: File };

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
          if (link.trim())
            open({ kind: 'join', invite: inviteFromText(link), area: areaFromText(link) });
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
                  <span>
                    {board.lookOnly ? 'Looking only, opened' : 'Opened'}
                    {dates.format(board.openedAt)}
                  </span>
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
  <div class="theme"><ThemePicker /></div>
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
    padding: clamp(28px, 11vh, 120px) 24px 32px clamp(24px, 9vw, 140px);
    box-sizing: content-box;
  }

  h1 {
    margin: 0;
    font-size: clamp(2.8rem, 6vw, 4.4rem);
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.035em;
  }

  .lead {
    max-width: 33em;
    margin: 18px 0 34px;
    font-size: 1.12rem;
    line-height: 1.5;
    color: var(--text-soft);
  }

  .error {
    padding: 10px 14px;
    border: 1px solid var(--tone-ember-edge);
    border-radius: 9px;
    background: var(--ember-tint);
    color: var(--ember);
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
    background: var(--surface);
  }

  .link {
    border: 0;
    padding: 4px 0;
    background: none;
    font-size: 14px;
    font-weight: 550;
    color: var(--accent);
  }

  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  h2 {
    margin: 28px 0 8px;
    font-size: 14px;
    font-weight: 550;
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
    border-top: 1px solid var(--line);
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
    color: var(--text-soft);
  }

  .theme {
    position: absolute;
    z-index: 1;
    right: 20px;
    top: 16px;
  }

  .theme :global(legend) {
    position: absolute;
    clip-path: inset(50%);
  }

  .moss {
    height: clamp(170px, 36vh, 420px);
    pointer-events: none;
  }

  @media (max-width: 760px) {
    main {
      padding-top: 84px;
    }
  }

  @media (max-width: 560px) {
    form {
      grid-template-columns: 1fr;
    }
  }
</style>
