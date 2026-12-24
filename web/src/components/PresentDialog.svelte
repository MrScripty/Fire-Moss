<script lang="ts">
  import { reorder } from '../lib/board/areas';
  import { getWorkspace } from '../lib/context';
  import Icon from './Icon.svelte';

  const workspace = getWorkspace();
  const { board, canEdit, people, presenting } = workspace;
  let dialog: HTMLDialogElement;
  let list = $state<HTMLOListElement>();
  let inviting = $state(true);
  let dragged = $state<number | null>(null);

  const others = $derived(people.others.size);

  export function open() {
    inviting = true;
    dialog.showModal();
  }

  function start(area: string) {
    dialog.close();
    presenting.start(area, canEdit && inviting && others > 0);
  }

  function move(from: number, to: number) {
    board.checkpoint();
    board.update(reorder(workspace.areas, from, to).map(([id, order]) => [id, { order }]));
    board.checkpoint();
  }

  /** The button goes with its row, so that it can be pressed again. */
  function step(from: number, by: number) {
    const id = workspace.areas[from]!.id;
    move(from, from + by);
    const name = by < 0 ? 'up' : 'down';
    requestAnimationFrame(() => {
      const row = list?.querySelector<HTMLElement>(`[data-area="${CSS.escape(id)}"]`);
      const button = row?.querySelector<HTMLButtonElement>(`.${name}:not(:disabled)`);
      (button ?? row?.querySelector<HTMLButtonElement>('.shift:not(:disabled)'))?.focus();
    });
  }

  function drawFirst() {
    dialog.close();
    workspace.tool = 'area';
  }
</script>

<dialog bind:this={dialog} class="panel" aria-labelledby="present-title">
  <h2 id="present-title">Present</h2>
  {#if workspace.areas.length === 0}
    <p>
      Presenting goes from one area of the board to the next. There are none yet{canEdit
        ? ': draw one around each thing you want to show'
        : ''}.
    </p>
    <div class="actions">
      {#if canEdit}
        <button class="button primary" onclick={drawFirst}>Draw an area</button>
      {/if}
      <button class="button" onclick={() => dialog.close()}>Close</button>
    </div>
  {:else}
    <p>Goes through the areas of the board in this order, which is the same for everyone here.</p>
    <ol bind:this={list}>
      {#each workspace.areas as area, place (area.id)}
        <li
          data-area={area.id}
          class={{ dragged: dragged === place, fixed: !canEdit }}
          draggable={canEdit}
          ondragstart={() => (dragged = place)}
          ondragend={() => (dragged = null)}
          ondragover={(event) => {
            if (dragged === null) return;
            event.preventDefault();
            if (dragged === place) return;
            move(dragged, place);
            dragged = place;
          }}
          ondrop={(event) => event.preventDefault()}
        >
          <span class="number">{place + 1}</span>
          <span class={['title', { untitled: !area.title }]}>{area.title || 'Untitled area'}</span>
          {#if canEdit}
            <button
              class="icon-button shift up"
              aria-label="Move {area.title || 'untitled area'} up"
              title="Earlier"
              disabled={place === 0}
              onclick={() => step(place, -1)}
            >
              <Icon name="up" size={16} />
            </button>
            <button
              class="icon-button shift down"
              aria-label="Move {area.title || 'untitled area'} down"
              title="Later"
              disabled={place === workspace.areas.length - 1}
              onclick={() => step(place, 1)}
            >
              <Icon name="down" size={16} />
            </button>
          {/if}
          <button
            class="icon-button"
            aria-label="Start with {area.title || 'untitled area'}"
            title="Start with this one"
            onclick={() => start(area.id)}
          >
            <Icon name="play" size={16} />
          </button>
        </li>
      {/each}
    </ol>
    {#if canEdit && others > 0}
      <label class="invite">
        <input type="checkbox" bind:checked={inviting} />
        {others === 1
          ? 'Invite the other person here to follow'
          : `Invite the ${others} others here to follow`}
      </label>
    {/if}
    <div class="actions">
      <button class="button primary" onclick={() => start(workspace.areas[0]!.id)}>Start</button>
      <button class="button" onclick={() => dialog.close()}>Close</button>
    </div>
  {/if}
</dialog>

<style>
  ol {
    max-height: min(420px, 46vh);
    margin: 0 -8px 16px;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    padding: 3px 4px 3px 8px;
    border-radius: 9px;
    cursor: grab;
  }

  .fixed {
    cursor: default;
  }

  li:hover,
  .dragged {
    background: var(--hover);
  }

  .number {
    width: 28px;
    flex: none;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .untitled {
    color: var(--text-soft);
  }

  li .icon-button {
    width: 32px;
    height: 32px;
    flex: none;
    color: var(--text-soft);
  }

  li .icon-button:hover:not(:disabled) {
    background: var(--surface);
    color: var(--text);
  }

  .invite {
    display: flex;
    align-items: center;
    gap: 9px;
    margin-bottom: 18px;
  }

  input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--accent);
  }

  .actions {
    display: flex;
    gap: 8px;
  }
</style>
