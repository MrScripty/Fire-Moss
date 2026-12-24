<script lang="ts">
  import { onMount } from 'svelte';
  import { rectBetween, type Rect } from '../../lib/canvas/geometry';
  import { group, type Spot } from '../../lib/comments/place';
  import { opening, type Thread } from '../../lib/comments/thread';
  import { nameOf } from '../../lib/comments/words';
  import { getWorkspace } from '../../lib/context';
  import Choices from './Choices.svelte';
  import Pin from './Pin.svelte';
  import ThreadBubble from './ThreadBubble.svelte';

  /** The pins, and whatever is open beside one. Drawn in pixels, so they keep their size. */
  const workspace = getWorkspace();
  const { camera, comments } = workspace;

  /** Pins closer than this would cover each other. */
  const REACH = 27;

  let surface: HTMLElement;
  onMount(() => {
    comments.surface = surface;
    return () => (comments.surface = null);
  });

  // Whatever was being marked is dropped with the tool.
  $effect(() => {
    if (workspace.tool !== 'comment') comments.marking = null;
  });

  let pointedAt = $state<string | null>(null);

  interface Placed extends Spot {
    thread: Thread;
  }
  const placed = $derived(
    [...comments.spots].map(([id, spot]): Placed => ({
      ...spot,
      thread: comments.threads.get(id)!,
    })),
  );
  const open = $derived(placed.find(({ thread }) => thread.id === comments.openId));
  // The open one stays apart, so that it can be told from its neighbours.
  const groups = $derived(
    group(
      placed.filter((pin) => pin !== open),
      camera.zoom,
      REACH,
    ),
  );
  const draftSpot = $derived(comments.draft && comments.locate(comments.draft));
  const chosen = $derived(
    comments.choices && groups.find(({ pins }) => pins[0]!.thread.id === comments.choices![0]),
  );
  const pointed = $derived(placed.find(({ thread }) => thread.id === pointedAt));
  const marked = $derived(
    comments.marking && rectBetween(comments.marking.from, comments.marking.to),
  );

  function where(at: { x: number; y: number }) {
    return { x: (at.x - camera.x) * camera.zoom, y: (at.y - camera.y) * camera.zoom };
  }

  function toScreen(rect: Rect): Rect {
    return { ...where(rect), w: rect.w * camera.zoom, h: rect.h * camera.zoom };
  }

  function describePin({ thread, tucked }: Placed): string {
    const { name, text } = opening(thread);
    const item = comments.target(thread.anchor)?.item;
    const about = item ? ` on ${nameOf(item)}` : '';
    const unread = comments.unread.has(thread.id) ? ', unread' : '';
    return `Comment by ${name}${about}: ${text.slice(0, 80)}${unread}${tucked ? ', out of sight' : ''}`;
  }
</script>

{#snippet outline(rect: Rect, color: string)}
  {const box = $derived(toScreen(rect))}
  <div
    class="area"
    style:transform="translate({box.x}px, {box.y}px)"
    style:width="{box.w}px"
    style:height="{box.h}px"
    style:--color={color}
  ></div>
{/snippet}

<div class="layer" bind:this={surface}>
  {#if workspace.tool === 'comment'}
    <!-- Lies over the items, so that a click comments on a button instead of pressing it. -->
    <div class="catcher"></div>
  {/if}

  {#if open?.area}{@render outline(open.area, opening(open.thread).color)}{/if}
  {#if pointed?.area && pointed !== open}
    {@render outline(pointed.area, opening(pointed.thread).color)}
  {/if}
  {#if draftSpot?.area}{@render outline(draftSpot.area, workspace.profile.color)}{/if}

  <!-- Moving the board moves this one element, however many pins there are. -->
  <div
    class="pins"
    role="group"
    aria-label="Comments on the board"
    style:transform="translate({-camera.x * camera.zoom}px, {-camera.y * camera.zoom}px)"
  >
    {#each groups as { pins, x, y } (pins[0]!.thread.id)}
      {const [first] = $derived(pins)}
      {#if first && pins.length === 1}
        <Pin
          message={opening(first.thread)}
          label={describePin(first)}
          x={x * camera.zoom}
          y={y * camera.zoom}
          tucked={first.tucked}
          small={first.onTrack}
          resolved={first.thread.resolved !== null}
          unread={comments.unread.has(first.thread.id)}
          onOpen={() => comments.open(first.thread.id)}
          onPoint={(on) => (pointedAt = on ? first.thread.id : null)}
        />
      {:else if first}
        <Pin
          count={pins.length}
          label="{pins.length} comments close together"
          x={x * camera.zoom}
          y={y * camera.zoom}
          tucked={pins.every(({ tucked }) => tucked)}
          unread={pins.some(({ thread }) => comments.unread.has(thread.id))}
          onOpen={() => {
            comments.close();
            comments.choices = pins.map(({ thread }) => thread.id);
          }}
        />
      {/if}
    {/each}
    {#if open}
      <Pin
        message={opening(open.thread)}
        label={describePin(open)}
        x={open.x * camera.zoom}
        y={open.y * camera.zoom}
        tucked={open.tucked}
        small={open.onTrack}
        resolved={open.thread.resolved !== null}
        chosen
        onOpen={() => comments.close()}
      />
    {/if}
    {#if draftSpot}
      <Pin
        message={workspace.profile}
        label="Your new comment"
        x={draftSpot.x * camera.zoom}
        y={draftSpot.y * camera.zoom}
        tucked={draftSpot.tucked}
        small={draftSpot.onTrack}
        chosen
      />
    {/if}
  </div>

  {#if comments.marking && marked}
    {const { to, keys } = $derived(comments.marking)}
    <div
      class="area"
      style:transform="translate({marked.x}px, {marked.y}px)"
      style:width="{marked.w}px"
      style:height="{marked.h}px"
      style:--color={workspace.profile.color}
    ></div>
    {#if keys}
      <div class="aim" style:transform="translate({to.x}px, {to.y}px)"></div>
    {/if}
  {/if}

  {#if chosen}
    <Choices threads={chosen.pins.map(({ thread }) => thread)} at={where(chosen)} />
  {:else if open}
    {#key open.thread.id}
      <ThreadBubble
        thread={open.thread}
        at={where(open)}
        from={open.area ? where(open.area).x : undefined}
      />
    {/key}
  {:else if draftSpot}
    {#key comments.draft}
      <ThreadBubble
        thread={null}
        at={where(draftSpot)}
        from={draftSpot.area ? where(draftSpot.area).x : undefined}
      />
    {/key}
  {/if}
</div>

<style>
  .layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .catcher {
    position: absolute;
    inset: 0;
    pointer-events: auto;
  }

  .pins {
    position: absolute;
    left: 0;
    top: 0;
  }

  .area {
    position: absolute;
    left: 0;
    top: 0;
    border-radius: 3px;
    outline: 2px solid light-dark(var(--color), color-mix(in oklab, var(--color), white 35%));
    /* Reads on a picture of any colour. */
    box-shadow:
      0 0 0 3.5px rgb(255 255 255 / 75%),
      inset 0 0 0 1px rgb(255 255 255 / 50%);
  }

  .aim {
    position: absolute;
    left: 0;
    top: 0;
  }

  .aim::before,
  .aim::after {
    content: '';
    position: absolute;
    border-radius: 1px;
    background: var(--accent);
    box-shadow: 0 0 0 1.5px var(--surface);
  }

  .aim::before {
    left: -1px;
    top: -13px;
    width: 2px;
    height: 26px;
  }

  .aim::after {
    left: -13px;
    top: -1px;
    width: 26px;
    height: 2px;
  }
</style>
