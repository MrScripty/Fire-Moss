<script lang="ts">
  import { INKS } from './ink';
  import { TONES, type Item } from '../lib/board/items';
  import { boundsOf, type Rect } from '../lib/canvas/geometry';
  import { getWorkspace } from '../lib/context';
  import Icon from './Icon.svelte';

  const workspace = getWorkspace();
  const { board, camera, items, people, selection } = workspace;
  const BAR_HEIGHT = 58;

  const chosen = $derived(
    [...selection].map((id) => items.get(id)).filter((item): item is Item => item !== undefined),
  );
  const only = $derived(chosen.length === 1 ? chosen[0] : undefined);
  const frame = $derived.by(() => {
    const bounds = boundsOf(chosen);
    return bounds && toScreen(bounds);
  });
  const allNotes = $derived(chosen.length > 0 && chosen.every((item) => item.type === 'note'));
  const allInk = $derived(
    chosen.length > 0 && chosen.every((item) => item.type === 'stroke' || item.type === 'shape'),
  );
  const download = $derived.by(() => {
    if (!only || !('asset' in only)) return null;
    const url = workspace.assets.url(only.asset, 'application/octet-stream');
    return url && { url, name: only.name };
  });
  /** Below the frame when there is no room above it. */
  const barTop = $derived.by(() => {
    if (!frame) return 0;
    const above = frame.y - BAR_HEIGHT;
    const below = Math.min(frame.y + frame.h + 14, camera.height - BAR_HEIGHT * 2.4);
    return above > 66 ? above : below;
  });
  const barLeft = $derived(
    frame ? Math.min(Math.max(frame.x + frame.w / 2, 190), Math.max(190, camera.width - 190)) : 0,
  );

  function toScreen(rect: Rect): Rect {
    return {
      x: (rect.x - camera.x) * camera.zoom,
      y: (rect.y - camera.y) * camera.zoom,
      w: rect.w * camera.zoom,
      h: rect.h * camera.zoom,
    };
  }

  function patchAll(
    patch: Parameters<typeof board.update>[0] extends Iterable<[string, infer P]> ? P : never,
  ) {
    board.checkpoint();
    board.update(chosen.map((item) => [item.id, patch]));
  }
</script>

{#each people.others as [peer, person] (peer)}
  {#each person.selection as id (id)}
    {@render remote(items.get(id), person.user.color)}
  {/each}
{/each}

{#snippet remote(item: Item | undefined, color: string)}
  {#if item}
    {@render outline(toScreen(item), color)}
  {/if}
{/snippet}

{#snippet outline(rect: Rect, color: string)}
  <div
    class="outline"
    style:transform="translate({rect.x}px, {rect.y}px)"
    style:width="{rect.w}px"
    style:height="{rect.h}px"
    style:--color={color}
  ></div>
{/snippet}

{#if chosen.length > 1}
  {#each chosen as item (item.id)}
    {@render outline(toScreen(item), 'var(--seta)')}
  {/each}
{/if}

{#if frame}
  <div
    class={['frame', { editing: workspace.active !== null }]}
    style:transform="translate({frame.x}px, {frame.y}px)"
    style:width="{frame.w}px"
    style:height="{frame.h}px"
  >
    {#if only && workspace.active === null}
      {#each ['nw', 'ne', 'sw', 'se'] as corner (corner)}
        <div class="corner {corner}" data-corner={corner}></div>
      {/each}
    {/if}
  </div>

  <div
    class="bar panel"
    role="toolbar"
    aria-label="Selected items"
    data-interactive
    style:transform="translate({barLeft}px, {barTop}px) translateX(-50%)"
  >
    {#if allNotes}
      {#each TONES as tone (tone)}
        <button
          class="swatch {tone}"
          aria-label="{tone === 'clear' ? 'No' : tone[0]?.toUpperCase() + tone.slice(1)} background"
          aria-pressed={chosen.every((item) => item.type === 'note' && item.tone === tone)}
          onclick={() => patchAll({ tone })}
        ></button>
      {/each}
      <span class="gap"></span>
    {:else if allInk}
      {#each INKS as ink (ink.color)}
        <button
          class="swatch"
          style:background={ink.color}
          aria-label="{ink.name} ink"
          aria-pressed={chosen.every((item) => 'color' in item && item.color === ink.color)}
          onclick={() => patchAll({ color: ink.color })}
        ></button>
      {/each}
      <span class="gap"></span>
    {/if}
    {#if download}
      <a class="icon-button" href={download.url} download={download.name} aria-label="Download">
        <Icon name="download" />
      </a>
    {/if}
    <button
      class="icon-button"
      aria-label="Duplicate"
      onclick={() => {
        board.checkpoint();
        workspace.select(board.duplicate([...selection], 24));
      }}
    >
      <Icon name="copy" />
    </button>
    <button
      class="icon-button"
      aria-label="Bring to front"
      onclick={() => board.restack(selection, 'front')}
    >
      <Icon name="front" />
    </button>
    <button
      class="icon-button"
      aria-label="Send to back"
      onclick={() => board.restack(selection, 'back')}
    >
      <Icon name="back" />
    </button>
    <button class="icon-button" aria-label="Delete" onclick={() => workspace.removeSelected()}>
      <Icon name="trash" />
    </button>
  </div>
{/if}

<style>
  .outline,
  .frame {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
  }

  .outline {
    outline: 1.5px solid var(--color);
    outline-offset: 2px;
    border-radius: 2px;
  }

  .frame {
    outline: 2px solid var(--seta);
    outline-offset: 2px;
    border-radius: 2px;
  }

  .corner {
    position: absolute;
    width: 26px;
    height: 26px;
    margin: -13px;
    pointer-events: auto;
    touch-action: none;
  }

  .corner::after {
    content: '';
    position: absolute;
    inset: 7px;
    border: 2px solid var(--seta);
    border-radius: 50%;
    background: #fff;
  }

  .nw {
    left: -3px;
    top: -3px;
    cursor: nwse-resize;
  }
  .ne {
    left: calc(100% + 3px);
    top: -3px;
    cursor: nesw-resize;
  }
  .sw {
    left: -3px;
    top: calc(100% + 3px);
    cursor: nesw-resize;
  }
  .se {
    left: calc(100% + 3px);
    top: calc(100% + 3px);
    cursor: nwse-resize;
  }

  .bar {
    position: absolute;
    left: 0;
    top: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    cursor: default;
  }

  .bar a {
    color: inherit;
  }

  .swatch {
    width: 26px;
    height: 26px;
    margin: 0 3px;
    flex: none;
    border: 1.5px solid rgb(23 37 28 / 25%);
    border-radius: 50%;
  }

  .swatch[aria-pressed='true'] {
    box-shadow:
      0 0 0 2px var(--lichen),
      0 0 0 4px var(--ink);
  }

  .paper {
    background: var(--tone-paper);
  }
  .moss {
    background: var(--tone-moss);
  }
  .ember {
    background: var(--tone-ember);
  }
  .sky {
    background: var(--tone-sky);
  }
  .sun {
    background: var(--tone-sun);
  }
  .clear {
    background: linear-gradient(135deg, #fff 46%, var(--seta) 46% 54%, #fff 54%);
  }

  .gap {
    width: 8px;
  }
</style>
