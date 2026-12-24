<script lang="ts">
  import { endsOf } from '../lib/board/diagram';
  import { isBox, isLine, type Item } from '../lib/board/items';
  import { boundsOf, type Rect } from '../lib/canvas/geometry';
  import { getWorkspace } from '../lib/context';

  /** The item that a line being drawn would hold on to. */
  const { target }: { target: string | null } = $props();
  const workspace = getWorkspace();
  const { camera, items, people, selection } = workspace;

  const chosen = $derived(
    [...selection].map((id) => items.get(id)).filter((item): item is Item => item !== undefined),
  );
  const only = $derived(chosen.length === 1 ? chosen[0] : undefined);
  const line = $derived(only && isLine(only) ? only : null);
  const frame = $derived.by(() => {
    const bounds = boundsOf(chosen);
    return bounds && toScreen(bounds);
  });
  const ends = $derived.by(() => {
    if (!line || !frame) return null;
    const { flipX, flipY } = line;
    return endsOf({ x: 0, y: 0, w: frame.w, h: frame.h, flipX, flipY });
  });
  const canBranch = $derived(only !== undefined && (isBox(only) || only.type === 'note'));
  const joining = $derived(workspace.dropTarget ? items.get(workspace.dropTarget) : undefined);

  function toScreen(rect: Rect): Rect {
    return {
      x: (rect.x - camera.x) * camera.zoom,
      y: (rect.y - camera.y) * camera.zoom,
      w: rect.w * camera.zoom,
      h: rect.h * camera.zoom,
    };
  }
</script>

{#each people.others as [peer, person] (peer)}
  {#each person.selection as id (id)}
    {@render outlineOf(items.get(id), person.user.color)}
  {/each}
{/each}

{#snippet outlineOf(item: Item | undefined, color: string)}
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
    {@render outline(toScreen(item), 'var(--accent)')}
  {/each}
{/if}

{@render outlineOf(target ? items.get(target) : undefined, 'var(--accent)')}

{#if joining}
  {const rect = $derived(toScreen(joining))}
  <div
    class="joining"
    style:transform="translate({rect.x}px, {rect.y}px)"
    style:width="{rect.w}px"
    style:height="{rect.h}px"
  >
    <span role="status">
      {joining.type === 'gallery' ? 'Release to add to this gallery' : 'Release to make a gallery'}
    </span>
  </div>
{/if}

{#if frame}
  <div
    class={['frame', { bare: line !== null }]}
    style:transform="translate({frame.x}px, {frame.y}px)"
    style:width="{frame.w}px"
    style:height="{frame.h}px"
  >
    {#if workspace.active === null && workspace.canEdit}
      {#if ends}
        {#each ['from', 'to'] as const as end (end)}
          <div
            class="handle end"
            data-end={end}
            style:left="{ends[end].x}px"
            style:top="{ends[end].y}px"
          ></div>
        {/each}
      {:else if only}
        {#each ['nw', 'ne', 'sw', 'se'] as corner (corner)}
          <div class="handle {corner}" data-corner={corner}></div>
        {/each}
        {#if canBranch}
          {#each ['top', 'right', 'bottom', 'left'] as side (side)}
            <div class="branch {side}" data-branch={side}></div>
          {/each}
        {/if}
      {/if}
    {/if}
  </div>
{/if}

<style>
  .outline,
  .joining,
  .frame {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
  }

  .outline {
    /* The colours of people are made for white text on them; as lines they need help in the dark. */
    outline: 1.5px solid light-dark(var(--color), color-mix(in oklab, var(--color), white 35%));
    outline-offset: 2px;
    border-radius: 10px;
  }

  .joining {
    display: grid;
    place-items: center;
    border: 2px solid var(--accent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--accent) 20%, transparent);
  }

  .joining span {
    padding: 6px 12px;
    border-radius: 9px;
    background: var(--accent);
    color: var(--on-accent);
    font-size: 14px;
    font-weight: 550;
    white-space: nowrap;
  }

  .frame {
    outline: 1.5px solid var(--accent);
    outline-offset: 3px;
    border-radius: 10px;
  }

  .frame.bare {
    outline: none;
  }

  .handle,
  .branch {
    position: absolute;
    width: 26px;
    height: 26px;
    margin: -13px;
    pointer-events: auto;
    touch-action: none;
  }

  .handle::after,
  .branch::after {
    content: '';
    position: absolute;
    inset: 8px;
    border: 1.5px solid var(--accent);
    border-radius: 3px;
    background: var(--surface);
  }

  .end {
    cursor: move;
  }

  .end::after {
    border-radius: 50%;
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

  .branch {
    left: 50%;
    top: 50%;
    cursor: crosshair;
  }

  .branch::after {
    inset: 9px;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--canvas);
  }

  .top {
    top: -22px;
  }
  .bottom {
    top: calc(100% + 22px);
  }
  .left {
    left: -22px;
  }
  .right {
    left: calc(100% + 22px);
  }
</style>
