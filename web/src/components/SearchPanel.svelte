<script lang="ts">
  import { tick } from 'svelte';
  import { areaAround } from '../lib/board/areas';
  import type { Margins, View } from '../lib/canvas/camera.svelte';
  import { fly } from '../lib/canvas/flight';
  import { getWorkspace } from '../lib/context';
  import type { Entry, Results } from '../lib/search/search';
  import Icon from './Icon.svelte';

  /**
   * Finds things on the board. The board stays in view beside it, and moves to
   * each result while someone steps through them.
   */
  const workspace = getWorkspace();
  const { camera } = workspace;
  const NOTHING: Results = { shown: [], total: 0 };
  const GAP = 16;
  /** Text on the board can be read from here on. */
  const LEGIBLE = 0.5;
  const isMac = /Mac|iP/.test(navigator.platform);

  let panel = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();
  let shown = $state(false);
  let query = $state('');
  /** The result that was stepped to, or null while the first one is only suggested. */
  let visited = $state<string | null>(null);
  /** Where to go back to when nothing was chosen. */
  let origin: { view: View; focus: Element | null } | null = null;

  const results = $derived(shown ? workspace.search.find(query) : NOTHING);
  const index = $derived(
    Math.max(
      0,
      results.shown.findIndex(({ entry }) => entry.key === visited),
    ),
  );

  /** Marks the result on the board, without selecting it for everyone to see. */
  const ring = $derived.by(() => {
    const rect = visited === null ? null : results.shown[index]?.entry.at();
    if (!rect) return null;
    const { x, y, zoom } = camera;
    return { x: (rect.x - x) * zoom, y: (rect.y - y) * zoom, w: rect.w * zoom, h: rect.h * zoom };
  });

  export async function open() {
    if (!shown) {
      const { x, y, zoom } = camera;
      origin = { view: { x, y, zoom }, focus: document.activeElement };
      shown = true;
      await tick();
    }
    input?.focus();
    input?.select();
  }

  function close() {
    shown = false;
    query = '';
    visited = null;
    origin = null;
  }

  /** Puts everything back as it was before the search. */
  function giveUp() {
    const before = origin;
    if (before && visited !== null) fly(camera, before.view);
    workspace.foundCell = null;
    close();
    if (before?.focus instanceof HTMLElement) before.focus.focus();
  }

  /** What the panel leaves free: the space beside it, or below it on a small screen. */
  function besidePanel(): Margins {
    const { width } = camera;
    const right = Math.max(camera.margins.right, workspace.comments.besides);
    const margins = { ...camera.margins, right };
    const box = panel?.getBoundingClientRect();
    if (!box) return margins;
    if (box.width > width / 2) return { ...margins, top: box.bottom + GAP * 3 };
    return { ...margins, left: box.right + GAP * 2 };
  }

  function goTo(entry: Entry, margins: Margins) {
    const rect = entry.at();
    if (!rect) return;
    workspace.following = null;
    // Keeps the zoom from one result to the next where possible.
    const zoom = entry.listed ? 1.5 : camera.zoom < LEGIBLE ? 1 : Math.min(camera.zoom, 1.5);
    fly(camera, camera.viewOf(rect, margins, zoom));
  }

  function step(by: number) {
    const count = results.shown.length;
    if (count === 0) return;
    const next = visited === null ? (by > 0 ? 0 : count - 1) : (index + by + count) % count;
    const { entry } = results.shown[next]!;
    visited = entry.key;
    workspace.foundCell = null;
    entry.preview?.();
    goTo(entry, besidePanel());
    document.getElementById(`found-${next}`)?.scrollIntoView({ block: 'nearest' });
  }

  function choose(entry: Entry) {
    if (visited !== entry.key) goTo(entry, camera.margins);
    entry.open();
    close();
    // From here on, keys are for what was found.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    // Neither the board nor the tools should act on what is typed here.
    event.stopPropagation();
    if (event.key === 'ArrowDown') step(1);
    else if (event.key === 'ArrowUp') step(-1);
    else if (event.key === 'Escape') giveUp();
    else if (event.key === 'Enter') {
      const result = results.shown[index];
      if (result) choose(result.entry);
    } else return;
    event.preventDefault();
  }

  /**
   * The browser's own search would only find what is on screen. Pressing
   * Ctrl+F a second time still opens it.
   */
  function onshortcut(event: KeyboardEvent) {
    const command = isMac ? event.metaKey : event.ctrlKey;
    if (!command || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'k' && key !== 'f') return;
    if (workspace.presenting.active || document.querySelector('dialog[open]')) return;
    if (key === 'f' && input && document.activeElement === input) return;
    event.preventDefault();
    event.stopPropagation();
    void open();
  }

  function onoutside(event: PointerEvent) {
    if (shown && !(event.target instanceof Node && panel?.contains(event.target))) close();
  }

  function where(entry: Entry): string {
    const rect = entry.at();
    const area = rect && areaAround(rect, workspace.areas);
    return area ? `${entry.kind} in ${area.title || 'an untitled area'}` : entry.kind;
  }
</script>

<svelte:window onkeydowncapture={onshortcut} onpointerdowncapture={onoutside} />

{#if ring}
  <div
    class="ring"
    style:transform="translate({ring.x}px, {ring.y}px)"
    style:width="{ring.w}px"
    style:height="{ring.h}px"
  ></div>
{/if}

{#if shown}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div role="search" class="panel" bind:this={panel} aria-label="Search this board" {onkeydown}>
    <div class="query">
      <Icon name="find" />
      <input
        bind:this={input}
        bind:value={query}
        oninput={() => (visited = null)}
        type="text"
        role="combobox"
        placeholder="Search this board"
        aria-label="Search this board"
        aria-expanded={results.shown.length > 0}
        aria-controls="found"
        aria-autocomplete="list"
        aria-activedescendant={results.shown.length > 0 ? `found-${index}` : undefined}
        autocomplete="off"
        spellcheck="false"
        enterkeyhint="go"
      />
      <button
        class="icon-button"
        aria-label="Close the search"
        title="Close (Esc)"
        onclick={giveUp}
      >
        <Icon name="close" size={18} />
      </button>
    </div>

    {#if results.shown.length > 0}
      <ul id="found" role="listbox" aria-label="Results">
        {#each results.shown as { entry, pieces }, place (entry.key)}
          <!-- The keys are handled in the text field, which keeps the focus. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="found-{place}"
            role="option"
            aria-selected={place === index}
            onclick={() => choose(entry)}
          >
            <span class="icon"><Icon name={entry.icon} size={18} /></span>
            <span class="text">
              {#each pieces as { text, found }, part (part)}{#if found}<mark>
                    {text}
                  </mark>{:else}{text}{/if}{/each}
            </span>
            <span class="kind">{where(entry)}</span>
          </li>
        {/each}
      </ul>
    {/if}
    <p role="status">
      {#if query.trim() && results.total === 0}
        Nothing on this board has “{query.trim()}” in it.
      {:else if query.trim() && results.total > results.shown.length}
        The best {results.shown.length} of {results.total}. Type more to narrow it down.
      {:else if query.trim()}
        {results.total === 1 ? '1 found' : `${results.total} found`}
      {:else if results.total > 0}
        Areas on this board. Type to find anything else.
      {:else}
        Type to find notes, cells, labels and files. Areas you make are listed here.
      {/if}
    </p>
  </div>
{/if}

<style>
  .ring {
    position: absolute;
    left: 0;
    top: 0;
    border-radius: 10px;
    outline: 2.5px solid var(--accent);
    outline-offset: 4px;
    pointer-events: none;
  }

  .panel {
    position: absolute;
    left: 16px;
    top: 72px;
    display: flex;
    flex-direction: column;
    width: min(400px, calc(100vw - 32px));
    max-height: calc(100% - 160px);
    overflow: hidden;
  }

  .query {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    padding: 6px 6px 6px 14px;
    color: var(--text-soft);
  }

  .query input {
    flex: 1;
    min-width: 0;
    height: 36px;
    border: 0;
    padding: 0;
    background: none;
    color: var(--text);
    font-size: 16px;
    outline: none;
  }

  ul {
    min-height: 0;
    margin: 0;
    padding: 6px;
    overflow-y: auto;
    border-top: 1px solid var(--line);
    scrollbar-width: thin;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 24px 1fr;
    column-gap: 8px;
    padding: 7px 10px 7px 8px;
    border-radius: 9px;
    cursor: pointer;
  }

  li:hover {
    background: var(--hover);
  }

  li[aria-selected='true'] {
    background: var(--accent-tint);
  }

  .icon {
    display: grid;
    grid-row: 1 / 3;
    place-items: center;
    align-self: start;
    height: 22px;
    color: var(--text-soft);
  }

  li[aria-selected='true'] .icon {
    color: var(--accent);
  }

  .text {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
    font-size: 14.5px;
  }

  mark {
    background: none;
    color: inherit;
    font-weight: 700;
    text-decoration: underline 2px color-mix(in srgb, var(--accent) 70%, transparent);
    text-underline-offset: 3px;
  }

  .kind {
    overflow: hidden;
    font-size: 13px;
    color: var(--text-soft);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  p {
    flex: none;
    margin: 0;
    padding: 9px 16px 11px;
    border-top: 1px solid var(--line);
    font-size: 13px;
    color: var(--text-soft);
  }

  /* Leaves the lower half to the board, which the results are shown on. */
  @media (max-width: 640px) {
    .panel {
      left: 8px;
      top: 8px;
      width: calc(100vw - 16px);
      max-height: 46%;
    }
  }

  @media (forced-colors: active) {
    li[aria-selected='true'] {
      outline: 2px solid;
      outline-offset: -2px;
    }
  }
</style>
