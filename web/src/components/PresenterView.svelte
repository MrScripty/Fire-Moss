<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { fly, onCourse } from '../lib/canvas/flight';
  import { getWorkspace } from '../lib/context';
  import { PRESENTED_ZOOM, WHOLE_WINDOW } from '../lib/presenting/fit';
  import Icon from './Icon.svelte';

  /** What the presenter has instead of the toolbars. Shown while the pointer moves. */
  const workspace = getWorkspace();
  const { camera, people, presenting, voice } = workspace;
  const IDLE_MS = 2600;

  let awake = $state(true);
  let fullscreen = $state(false);
  let pointer = $state.raw<{ x: number; y: number } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const view = $derived(
    presenting.area && camera.viewOf(presenting.area, WHOLE_WINDOW, PRESENTED_ZOOM),
  );
  const title = $derived(presenting.area?.title || 'Untitled area');
  const audience = $derived.by(() => {
    const names = presenting.followers;
    const [first, second] = names;
    if (names.length === 0) return people.others.size > 0 ? 'Nobody is following' : '';
    if (names.length === 1) return `${first} is following`;
    if (names.length === 2) return `${first} and ${second} are following`;
    return `${first}, ${second} and ${names.length - 2} more are following`;
  });

  $effect(() => people.set('presenting', presenting.shown));

  // To the area, and along with it when it or the window changes.
  $effect(() => {
    if (view && !presenting.closeUp) untrack(() => fly(camera, view));
  });

  // Whatever else moves the board does so to look closer, or around.
  $effect(() => {
    const { visible } = camera;
    untrack(() => {
      if (view && !onCourse(camera)) presenting.closeUp = visible;
    });
  });

  $effect(() => {
    if (presenting.area) return;
    // What to show next is not something to be asked again for.
    if (!untrack(() => presenting.goOn())) {
      workspace.notify('The last area was deleted, so there is nothing more to present');
    }
  });

  function wake() {
    awake = true;
    clearTimeout(timer);
    timer = setTimeout(() => (awake = false), IDLE_MS);
  }

  async function enterFullscreen() {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch (error) {
      // The button stays, and presenting works in the window as well.
      console.warn('The browser did not allow full screen', error);
    }
  }

  onMount(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    wake();
    if (document.fullscreenEnabled) void enterFullscreen();
    return () => {
      clearTimeout(timer);
      people.set('presenting', null);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  });

  function onfullscreenchange() {
    const { documentElement, fullscreenElement } = document;
    // Browsers keep the Escape key that leaves full screen to themselves. A clip
    // on the board may also have been in full screen.
    if (fullscreen && !fullscreenElement) presenting.stop();
    fullscreen =
      fullscreenElement === documentElement || (fullscreen && fullscreenElement !== null);
  }

  const KEYS: Record<string, () => void> = {
    ArrowRight: () => presenting.go(1),
    ArrowDown: () => presenting.go(1),
    PageDown: () => presenting.go(1),
    ' ': () => presenting.go(1),
    Enter: () => presenting.go(1),
    ArrowLeft: () => presenting.go(-1),
    ArrowUp: () => presenting.go(-1),
    PageUp: () => presenting.go(-1),
    Backspace: () => presenting.go(-1),
    Home: () => presenting.go(-Infinity),
    End: () => presenting.go(Infinity),
    Escape: () => presenting.stop(),
    '+': () => camera.zoomBy(1.25),
    '=': () => camera.zoomBy(1.25),
    '-': () => camera.zoomBy(0.8),
    '0': () => (presenting.closeUp = null),
    l: () => (presenting.laser = !presenting.laser),
  };

  function onkeydown(event: KeyboardEvent) {
    const target = event.target as Element;
    // These use a button that has the focus, or play a clip.
    const pressing = event.key === ' ' || event.key === 'Enter';
    if (pressing && target.closest?.('button, a, input, select, textarea')) return;
    // The tools are away, and so are their keys.
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const run = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!run) return;
    event.preventDefault();
    run();
  }
</script>

<svelte:window
  onkeydowncapture={onkeydown}
  onpointermove={(event) => {
    pointer = { x: event.clientX, y: event.clientY };
    wake();
  }}
  onpointerdown={wake}
  onfocusin={wake}
/>
<svelte:document {onfullscreenchange} />

<!-- Tells the styles below that the usual pointer would only be in the way. -->
<div hidden class={{ 'no-pointer': !awake || presenting.laser }}></div>
{#if presenting.laser && pointer}
  <div class="laser" style:transform="translate({pointer.x}px, {pointer.y}px)">
    <i class="laser-dot"></i>
  </div>
{/if}

<div class={['controls panel', { asleep: !awake }]} role="toolbar" aria-label="Presenting">
  <button
    class="icon-button"
    aria-label="Previous area"
    title="Previous area (left arrow)"
    disabled={presenting.place <= 0}
    onclick={() => presenting.go(-1)}
  >
    <Icon name="previous" />
  </button>
  <button
    class="where"
    title={presenting.closeUp ? 'Show the whole area again' : title}
    disabled={!presenting.closeUp}
    onclick={() => (presenting.closeUp = null)}
  >
    <span class="count">{presenting.place + 1} of {workspace.areas.length}</span>
    <strong role="status">{title}</strong>
    {#if presenting.closeUp}<span class="back">Show all of it</span>{/if}
  </button>
  <button
    class="icon-button"
    aria-label="Next area"
    title="Next area (right arrow, space or a click)"
    disabled={presenting.place >= workspace.areas.length - 1}
    onclick={() => presenting.go(1)}
  >
    <Icon name="next" />
  </button>
  <span class="rule"></span>
  {#if audience}<span class="audience" role="status">{audience}</span>{/if}
  {#if people.others.size > 0}
    {#if workspace.canEdit}
      <button
        class="icon-button"
        aria-label="Invite people here to follow"
        title={presenting.inviting
          ? 'People here are invited to follow'
          : 'Invite people here to follow'}
        aria-pressed={presenting.inviting}
        onclick={() => (presenting.inviting = !presenting.inviting)}
      >
        <Icon name="people" />
      </button>
    {/if}
    <button
      class="icon-button"
      aria-label="Point with a red dot"
      aria-keyshortcuts="L"
      title="Point with a red dot (L)"
      aria-pressed={presenting.laser}
      onclick={() => (presenting.laser = !presenting.laser)}
    >
      <Icon name="laser" />
    </button>
  {/if}
  {#if voice.joined}
    <button
      class="icon-button"
      aria-label={voice.muted ? 'Unmute' : 'Mute'}
      title={voice.muted ? 'Unmute' : 'Mute'}
      aria-pressed={voice.muted}
      onclick={() => voice.setMuted(!voice.muted)}
    >
      <Icon name={voice.muted ? 'mic-off' : 'mic'} />
    </button>
  {/if}
  {#if !fullscreen && document.fullscreenEnabled}
    <button
      class="icon-button"
      aria-label="Full screen"
      title="Full screen"
      onclick={() => void enterFullscreen()}
    >
      <Icon name="fullscreen" />
    </button>
  {/if}
  <button class="button" title="Stop presenting (Esc)" onclick={() => presenting.stop()}>
    Stop presenting
  </button>
</div>

<style>
  :global(body:has(.no-pointer) .stage),
  :global(body:has(.no-pointer) .stage *) {
    cursor: none !important;
  }

  .laser {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 2;
    pointer-events: none;
  }

  .laser :global(.laser-dot) {
    margin: -8px;
  }

  .controls {
    position: absolute;
    left: 50%;
    bottom: 16px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 2px;
    width: max-content;
    max-width: calc(100vw - 16px);
    padding: 4px;
    transform: translateX(-50%);
    transition: opacity 200ms;
  }

  /* Out of the way for a tap as well, which goes on to the next area. */
  .asleep:not(:hover, :focus-within) {
    opacity: 0;
    pointer-events: none;
  }

  .where {
    display: flex;
    align-items: baseline;
    gap: 9px;
    min-width: 0;
    max-width: 380px;
    height: 36px;
    border: 0;
    border-radius: 9px;
    padding: 0 8px;
    background: none;
    line-height: 36px;
    white-space: nowrap;
  }

  .where:disabled {
    opacity: 1;
  }

  .where:hover:not(:disabled) {
    background: var(--hover);
  }

  .count,
  .audience {
    font-size: 13.5px;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }

  strong {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .back {
    flex: none;
    font-size: 13.5px;
    font-weight: 550;
    color: var(--accent);
  }

  .audience {
    max-width: 300px;
    margin: 0 8px 0 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rule {
    width: 1px;
    height: 20px;
    margin: 0 5px;
    background: var(--line);
  }

  @media (max-width: 640px) {
    .where {
      max-width: calc(100vw - 104px);
    }
    .rule {
      display: none;
    }
  }
</style>
