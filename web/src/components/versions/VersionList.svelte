<script lang="ts">
  import { formatBytes, formatWhen } from '../../lib/format';
  import { MAX_REMARK, type Version } from '../../lib/versions/versions';
  import Icon from '../Icon.svelte';

  interface Props {
    /** Oldest first. */
    versions: Version[];
    /** Ids of what is being looked at: one, or two that are compared. */
    sides: string[];
    /** Whether the person may change the board. */
    editable: boolean;
    onPick: (side: number, id: string) => void;
    onBringBack: (version: Version) => void;
    onSave: (version: Version, number: number) => void;
    onRemark: (version: Version, words: string) => void;
  }
  const { versions, sides, editable, onPick, onBringBack, onSave, onRemark }: Props = $props();

  let editing = $state<string | null>(null);
  const comparing = $derived(sides.length > 1);
  const rows = $derived(
    versions.map((version, index) => ({ version, number: index + 1 })).toReversed(),
  );
  const numberOf = (id: string) => versions.findIndex((version) => version.id === id) + 1;

  function finish(version: Version, words: string) {
    if (editing !== version.id) return;
    editing = null;
    if (words.trim() !== version.remark) onRemark(version, words);
  }

  const focus = (element: HTMLElement) => element.focus();
</script>

{#snippet about(version: Version, number: number)}
  <span class="title">
    Version {number}
    {#if number === versions.length}<span class="shown">On the board</span>{/if}
  </span>
  <span class="details">
    {#if version.at}
      {version.by || 'Someone'}, {formatWhen(version.at)}
    {:else}
      Added before versions were kept
    {/if}
  </span>
  <span class="details">
    {formatBytes(version.bytes)}, {version.name}
  </span>
  {#if version.again && numberOf(version.again) > 0}
    <span class="details">Brought back from version {numberOf(version.again)}</span>
  {/if}
{/snippet}

<ol aria-label="Versions, newest first">
  {#each rows as { version, number } (version.id)}
    {const shown = $derived(number === versions.length)}
    <li class={{ chosen: sides.includes(version.id) }}>
      {#if comparing}
        <div class="sides" role="group" aria-label="Compare version {number}">
          {#each ['A', 'B'] as letter, side (letter)}
            <button
              class="side"
              aria-label="Version {number} as {letter}"
              aria-pressed={sides[side] === version.id}
              onclick={() => onPick(side, version.id)}
            >
              {letter}
            </button>
          {/each}
        </div>
      {/if}
      {#if comparing}
        <div class="about">{@render about(version, number)}</div>
      {:else}
        <button
          class="about"
          aria-pressed={sides[0] === version.id}
          onclick={() => onPick(0, version.id)}
        >
          {@render about(version, number)}
        </button>
      {/if}
      <div class="actions">
        {#if editable}
          <button
            class="icon-button"
            aria-label="{version.remark ? 'Change' : 'Add'} the remark on version {number}"
            title={version.remark ? 'Change the remark' : 'Add a remark'}
            onclick={() => (editing = editing === version.id ? null : version.id)}
          >
            <Icon name="pen" size={17} />
          </button>
          {#if !shown}
            <button
              class="icon-button"
              aria-label="Bring back version {number}"
              title="Bring back, as the newest version"
              onclick={() => onBringBack(version)}
            >
              <Icon name="undo" size={17} />
            </button>
          {/if}
        {/if}
        <button
          class="icon-button"
          aria-label="Save version {number}"
          title="Save to this computer"
          onclick={() => onSave(version, number)}
        >
          <Icon name="download" size={17} />
        </button>
      </div>
      {#if editing === version.id}
        <input
          class="remark"
          value={version.remark}
          maxlength={MAX_REMARK}
          placeholder="What changed?"
          aria-label="Remark on version {number}"
          {@attach focus}
          onblur={(event) => finish(version, event.currentTarget.value)}
          onkeydown={(event) => {
            if (event.key === 'Enter') finish(version, event.currentTarget.value);
            if (event.key !== 'Escape') return;
            // Only leaves the field, not the dialog.
            event.preventDefault();
            event.stopPropagation();
            editing = null;
          }}
        />
      {:else if version.remark}
        <p class="remark">{version.remark}</p>
      {/if}
    </li>
  {/each}
</ol>

<style>
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    padding: 6px;
    border-radius: 10px;
  }

  li + li {
    margin-top: 2px;
  }

  li.chosen {
    background: var(--accent-tint);
  }

  .about {
    grid-row: 1;
    grid-column: 2 / -1;
    display: grid;
    gap: 1px;
    border: 0;
    border-radius: 7px;
    padding: 3px 6px;
    background: none;
    text-align: left;
  }

  button.about:hover .title {
    color: var(--accent);
  }

  .title {
    /* The buttons are at the end of this line. */
    padding-right: 92px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
    font-size: 14.5px;
    font-weight: 600;
  }

  .shown {
    font-size: 12.5px;
    font-weight: 550;
    color: var(--accent);
  }

  .details {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    color: var(--text-soft);
  }

  .actions {
    grid-row: 1;
    grid-column: 3;
    display: flex;
  }

  .actions .icon-button {
    width: 30px;
    height: 30px;
    color: var(--text-soft);
  }

  .actions .icon-button:hover {
    color: var(--text);
  }

  .sides {
    display: grid;
    gap: 4px;
    padding: 4px 4px 0 2px;
  }

  .side {
    width: 28px;
    height: 26px;
    border: 1px solid var(--line-strong);
    border-radius: 7px;
    padding: 0;
    background: var(--surface);
    font-size: 13px;
    font-weight: 600;
    color: var(--text-soft);
  }

  .side[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }

  .remark {
    grid-column: 2 / -1;
    margin: 4px 6px 4px;
    font-size: 13.5px;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  input.remark {
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 5px 9px;
    background: var(--surface);
  }
</style>
