<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import { keptBy, keptState } from '../lib/keeper/presence';
  import { messageOf } from '../lib/workspace.svelte';
  import { canShareScreen } from '../lib/screen/screens.svelte';
  import BoardMenu from './BoardMenu.svelte';
  import CommentsButton from './comments/CommentsButton.svelte';
  import FilesDialog from './FilesDialog.svelte';
  import HistoryButton from './history/HistoryButton.svelte';
  import Icon from './Icon.svelte';
  import PresentDialog from './PresentDialog.svelte';
  import ShareDialog from './ShareDialog.svelte';

  const { onLeave, onSearch }: { onLeave: () => void; onSearch: () => void } = $props();
  const workspace = getWorkspace();
  const { links, people, screens, voice } = workspace;

  let share: ShareDialog;
  let menu: BoardMenu;
  let files: FilesDialog;
  let present: PresentDialog;

  const keepers = $derived([...people.keepers.values()]);
  const crowd = $derived([...people.others]);
  const status = $derived.by(() => {
    if (crowd.length === 1) return '1 other person here';
    if (crowd.length > 1) return `${crowd.length} other people here`;
    return workspace.online ? 'Only you are here' : 'Connecting';
  });

  function route(peer: string): string {
    void workspace.linkVersion;
    return links.isDirect(peer) ? 'connected directly' : 'connected through a relay';
  }

  function initials(name: string): string {
    const words = name.split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
    return letters
      .map((word) => [...(word ?? '')][0] ?? '')
      .join('')
      .toUpperCase();
  }

  async function shareScreen() {
    try {
      const id = await screens.start(workspace.camera.center);
      if (id) workspace.select([id]);
    } catch (error) {
      // Closing the browser's own picker ends up here as well.
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        workspace.notify('Nothing was shared');
      } else {
        workspace.notify(messageOf(error, 'Could not share the screen'), 'error');
      }
    }
  }

  async function joinVoice() {
    try {
      await voice.join();
    } catch (error) {
      const refused = error instanceof DOMException && error.name === 'NotAllowedError';
      workspace.notify(
        refused
          ? 'Voice chat needs your microphone. Allow it in the browser and try again.'
          : `Could not join the voice chat: ${messageOf(error, 'no microphone was found')}`,
        'error',
      );
    }
  }
</script>

<header class="bar panel left" data-panel="top">
  <button class="icon-button" aria-label="All boards" title="All boards" onclick={onLeave}>
    <Icon name="home" />
  </button>
  {#if !workspace.canEdit}
    <div class="names">
      <span class="title fixed">{workspace.title || 'Untitled board'}</span>
      <span class="looking" title="Your link lets you look at this board, not change it">
        <Icon name="eye" size={16} /> Looking only
      </span>
    </div>
  {:else}
    <input
      class="title"
      value={workspace.title}
      placeholder="Untitled board"
      aria-label="Board name"
      maxlength="120"
      oninput={(event) => workspace.board.setTitle(event.currentTarget.value)}
      onkeydown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  {/if}
  <button
    class="icon-button"
    aria-label="Search this board"
    aria-keyshortcuts="Control+K"
    title="Search this board (Ctrl+K)"
    onclick={onSearch}
  >
    <Icon name="find" />
  </button>
  <button
    class="icon-button"
    aria-label="Files on this board"
    title="Files on this board"
    onclick={() => files.open()}
  >
    <Icon name="folder" />
  </button>
  <CommentsButton />
  <HistoryButton />
  <button
    class="icon-button"
    aria-label="Present this board"
    title="Present this board, area by area"
    onclick={() => present.open()}
  >
    <Icon name="present" />
  </button>
  <button
    class="icon-button"
    aria-label="Board settings"
    title="Board settings"
    onclick={() => menu.open()}
  >
    <Icon name="menu" />
  </button>
</header>

<div class="bar panel right" data-panel="top">
  <span class="status" role="status">{status}</span>
  {#if keepers.length > 0}
    <span class="kept" title={keptState(keepers)}>
      <span class="light" aria-hidden="true"></span>
      <span class="keeper">Kept online by {keptBy(keepers)}</span>
    </span>
  {/if}
  <ul aria-label="People here">
    {#each crowd as [peer, person] (peer)}
      <li>
        <button
          class={['face', { speaking: voice.speaking.has(peer) }]}
          style:background={person.user.color}
          aria-pressed={workspace.following === peer}
          aria-label="Follow {person.user.name}, {route(peer)}{person.voice
            ? person.voice.muted
              ? ', muted'
              : ', in voice chat'
            : ''}{person.canEdit ? '' : ', looking only'}"
          title="{person.user.name}, {route(peer)}{person.canEdit
            ? ''
            : ', looking only'}. Click to follow."
          onclick={() => (workspace.following = workspace.following === peer ? null : peer)}
        >
          {initials(person.user.name)}
          {#if person.voice}
            <span class="badge">
              <Icon name={person.voice.muted ? 'mic-off' : 'mic'} size={11} />
            </span>
          {/if}
        </button>
      </li>
    {/each}
  </ul>

  {#if canShareScreen() && workspace.canEdit}
    <button
      class={['icon-button', { live: screens.sharing }]}
      aria-label={screens.sharing ? 'Stop sharing your screen' : 'Share your screen'}
      title={screens.sharing ? 'Stop sharing your screen' : 'Share your screen'}
      aria-pressed={screens.sharing !== null}
      disabled={screens.starting}
      onclick={() => (screens.sharing ? screens.stop() : void shareScreen())}
    >
      <Icon name={screens.sharing ? 'screen-off' : 'screen'} />
    </button>
  {/if}
  {#if voice.joined}
    <button
      class={['icon-button', { live: voice.muted }]}
      aria-label={voice.muted ? 'Unmute' : 'Mute'}
      title={voice.muted ? 'Unmute' : 'Mute'}
      aria-pressed={voice.muted}
      onclick={() => voice.setMuted(!voice.muted)}
    >
      <Icon name={voice.muted ? 'mic-off' : 'mic'} />
    </button>
    <button class="button leave" onclick={() => void voice.leave()}>
      <Icon name="leave" size={18} /> Leave voice
    </button>
  {:else}
    <button class="button" onclick={joinVoice} disabled={voice.joining}>
      <Icon name="mic" size={18} /> <span>Join voice</span>
    </button>
  {/if}
  <button class="button primary" onclick={() => share.open()}>
    <Icon name="share" size={18} /> <span>Invite</span>
  </button>
</div>

{#if workspace.following}
  <div class="following panel" role="status" data-panel="top">
    Following {people.others.get(workspace.following)?.user.name}
    <button class="button" onclick={() => (workspace.following = null)}>Stop</button>
  </div>
{/if}

<ShareDialog bind:this={share} />
<BoardMenu bind:this={menu} />
<FilesDialog bind:this={files} />
<PresentDialog bind:this={present} />

<style>
  .bar {
    position: absolute;
    top: 16px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
  }

  .left {
    left: 16px;
  }

  .right {
    right: 16px;
  }

  .title {
    width: 190px;
    height: 36px;
    border: 0;
    border-radius: 9px;
    padding: 0 8px;
    background: none;
    font-weight: 550;
    text-overflow: ellipsis;
  }

  input.title:hover {
    background: var(--hover);
  }

  .names {
    display: flex;
    align-items: center;
  }

  .fixed {
    width: auto;
    max-width: 190px;
    overflow: hidden;
    line-height: 36px;
    white-space: nowrap;
  }

  .looking {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    margin: 0 4px;
    padding: 0 9px 0 7px;
    border-radius: 7px;
    background: var(--accent-tint);
    color: var(--accent);
    font-size: 13px;
    font-weight: 550;
    white-space: nowrap;
  }

  .status {
    padding-left: 10px;
    font-size: 13.5px;
    color: var(--text-soft);
    white-space: nowrap;
  }

  .kept {
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: 230px;
    padding-left: 10px;
    font-size: 13.5px;
    color: var(--text-soft);
    white-space: nowrap;
  }

  .keeper {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .light {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }

  ul {
    display: flex;
    gap: 4px;
    margin: 0 4px;
    padding: 0;
    list-style: none;
  }

  .face {
    position: relative;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 50%;
    color: #fff;
    font-size: 12.5px;
    font-weight: 600;
  }

  .face[aria-pressed='true'] {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--text);
  }

  .face.speaking {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--accent);
  }

  .badge {
    position: absolute;
    right: -4px;
    bottom: -4px;
    display: grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 0 0 1px var(--line);
  }

  .following {
    position: absolute;
    left: 50%;
    top: 80px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 6px 6px 16px;
    transform: translateX(-50%);
    white-space: nowrap;
  }

  .following .button {
    height: 30px;
  }

  .live[aria-pressed='true'] {
    background: var(--ember-tint);
    color: var(--ember);
  }

  @media (max-width: 900px) {
    .status {
      display: none;
    }
    .title {
      width: 120px;
    }
    /* The light stays. What it means is read out, and shown under Invite. */
    .kept {
      padding: 0 6px 0 10px;
    }
    .keeper {
      position: absolute;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
    }
  }

  @media (max-width: 640px) {
    /* The name gives way, so that every button stays in reach. */
    .left {
      max-width: calc(100vw - 32px);
    }
    .left > :global(:not(.title)) {
      flex: none;
    }
    .title {
      min-width: 0;
    }
    .right {
      top: 72px;
    }
    .following {
      top: 128px;
    }
    /* Under each other, because there is no room beside each other. */
    .left > .names {
      flex-direction: column;
      align-items: flex-start;
      flex: 0 1 120px;
      min-width: 0;
      padding: 0 5px;
    }
    .fixed {
      max-width: 100%;
      height: 19px;
      padding: 0;
      font-size: 14px;
      line-height: 19px;
    }
    .looking {
      height: 17px;
      margin: 0;
      padding: 0;
      background: none;
      font-size: 12.5px;
    }
  }
</style>
