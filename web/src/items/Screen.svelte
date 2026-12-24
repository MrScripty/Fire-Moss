<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import type { ScreenItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';

  const { item }: { item: ScreenItem } = $props();
  const workspace = getWorkspace();
  const { people, screens, session } = workspace;

  const mine = $derived(item.owner === session.id);
  const picture = $derived(screens.picture(item));
  const name = $derived(people.others.get(item.owner)?.user.name);
  /** Showing the whole screen inside itself would repeat without end. */
  const mirrored = $derived(
    mine &&
      picture?.kind === 'stream' &&
      picture.stream.getVideoTracks()[0]?.getSettings().displaySurface === 'monitor',
  );

  let frame: HTMLElement;
  let video: HTMLVideoElement | undefined = $state();
  let muted = $state(false);
  /** Whether the first picture has arrived. */
  let started = $state(false);

  $effect(() => {
    if (!video || picture?.kind !== 'stream') return;
    const element = video;
    started = false;
    element.srcObject = picture.stream;
    element.play().catch((error: unknown) => {
      // Sound needs a click on the page first; the picture does not.
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return;
      muted = true;
      element.muted = true;
      element.play().catch((reason) => console.warn('Could not show the screen', reason));
    });
    return () => (element.srcObject = null);
  });

  async function fill() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await frame.requestFullscreen();
    } catch {
      workspace.notify('This browser would not show the screen in full', 'error');
    }
  }
</script>

<div class="card screen" bind:this={frame}>
  {#if picture && !mirrored}
    {#if picture.kind === 'stream'}
      <video
        bind:this={video}
        muted={mine || muted}
        autoplay
        playsinline
        onresize={() => (started = true)}
        onplaying={() => (started = true)}
      ></video>
      {#if !started}<p class="over" role="status">Waiting for the picture</p>{/if}
    {:else}
      <img src={picture.url} alt="Screen shared by {name}" draggable="false" />
    {/if}
  {:else}
    <p role="status">
      {#if mirrored}
        Everyone on this board can see your screen
      {:else if mine || !name}
        This screen is no longer being shared
      {:else if people.others.get(item.owner)?.screen === item.id}
        Waiting for the picture
      {:else}
        {name} is no longer sharing this screen
      {/if}
    </p>
  {/if}

  <div class="bar">
    <span class={['live', { on: picture }]}><Icon name="screen" size={16} /></span>
    <span class="whose">{mine ? 'Your screen' : `${name ?? 'Someone'}’s screen`}</span>
    {#if picture?.kind === 'frame'}
      <span class="note">Slower picture, no direct connection</span>
    {:else if mine && screens.soundHeld}
      <span
        class="note"
        role="status"
        title="Your browser cannot keep voices out of the sound of your computer, so people would hear them twice. Share a browser tab to keep its sound, or use Chrome or Edge 141 or later on Windows."
      >
        Sound paused while others talk
      </span>
    {/if}
    <span class="space"></span>
    {#if mine && picture}
      <button class="stop" data-interactive onclick={() => screens.stop()}>Stop sharing</button>
    {:else if picture}
      {#if picture.kind === 'stream'}
        <button
          class="icon-button"
          data-interactive
          aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
          title={muted ? 'Turn sound on' : 'Turn sound off'}
          onclick={() => (muted = !muted)}
        >
          <Icon name={muted ? 'sound-off' : 'sound'} size={18} />
        </button>
      {/if}
      <button
        class="icon-button"
        data-interactive
        aria-label="Full screen"
        title="Full screen"
        onclick={fill}
      >
        <Icon name="fullscreen" size={18} />
      </button>
    {/if}
  </div>
</div>

<style>
  .screen {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  video,
  img {
    flex: 1;
    min-height: 0;
    width: 100%;
    object-fit: contain;
    background: #000;
  }

  p {
    flex: 1;
    display: grid;
    place-content: center;
    margin: 0;
    padding: 16px;
    background: var(--sunken);
    color: var(--text-soft);
    text-align: center;
  }

  .over {
    position: absolute;
    inset: 0 0 38px;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    height: 38px;
    padding: 0 5px 0 12px;
    font-size: 13.5px;
    white-space: nowrap;
  }

  .live {
    display: grid;
    color: var(--text-soft);
  }

  .live.on {
    color: var(--ember);
  }

  .whose {
    font-weight: 550;
  }

  .bar .icon-button {
    width: 30px;
    height: 30px;
  }

  .note {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-soft);
  }

  .space {
    flex: 1;
  }

  .stop {
    height: 28px;
    border: 0;
    border-radius: 8px;
    padding: 0 11px;
    background: var(--ember-tint);
    color: var(--ember);
    font-size: 13px;
    font-weight: 550;
  }

  .stop:hover {
    background: var(--ember);
    color: var(--on-ember);
  }
</style>
