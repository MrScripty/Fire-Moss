<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import { formatBytes, formatWhen } from '../../lib/format';
  import { diffLines, plainText, type DiffLine } from '../../lib/versions/diff';
  import { sideName, type Side } from './side';

  /** Files that cannot be shown: what is known about them, and the text if it is that. */
  const { sides }: { sides: Side[] } = $props();
  const { assets } = getWorkspace();

  type Content =
    | { kind: 'lines'; lines: DiffLine[]; added: number; removed: number }
    | { kind: 'note'; note: string };

  const content = $derived(read(sides));

  async function read(shown: Side[]): Promise<Content> {
    const texts = await Promise.all(
      shown.map(async ({ version }) => plainText(await assets.load(version.asset, version.name))),
    );
    const [a, b] = texts;
    if (typeof a !== 'string' || b === null) {
      return {
        kind: 'note',
        note: `Fire Moss cannot show what is in ${shown.length > 1 ? 'these files' : 'this file'}. Save ${shown.length > 1 ? 'them' : 'it'} to look inside.`,
      };
    }
    const lines = diffLines(a, b ?? a);
    if (!lines) {
      return { kind: 'note', note: 'Too much is different to compare these texts line by line.' };
    }
    const count = (kind: DiffLine['kind']) => lines.filter((line) => line.kind === kind).length;
    return { kind: 'lines', lines, added: count('added'), removed: count('removed') };
  }

  const MARKS = { same: ' ', added: '+', removed: '-' } as const;
  const SPOKEN = { same: '', added: 'Added: ', removed: 'Removed: ' } as const;
</script>

<div class="files">
  <table>
    <thead>
      <tr>
        <td></td>
        {#each sides as side (side.letter)}<th scope="col">
            {sideName(side, sides.length > 1)}
          </th>{/each}
      </tr>
    </thead>
    <tbody>
      <tr>
        <th scope="row">Name</th>
        {#each sides as { letter, version } (letter)}<td>{version.name}</td>{/each}
      </tr>
      <tr>
        <th scope="row">Size</th>
        {#each sides as { letter, version } (letter)}<td>{formatBytes(version.bytes)}</td>{/each}
      </tr>
      <tr>
        <th scope="row">Added</th>
        {#each sides as { letter, version } (letter)}
          <td>{version.at ? formatWhen(version.at) : 'Before versions were kept'}</td>
        {/each}
      </tr>
    </tbody>
  </table>

  {#await content then shown}
    {#if shown.kind === 'note'}
      <p>{shown.note}</p>
    {:else}
      {#if sides.length > 1}
        <p role="status">
          {shown.added + shown.removed === 0
            ? 'The text is the same.'
            : `From A to B: ${shown.added} ${shown.added === 1 ? 'line' : 'lines'} added, ${shown.removed} removed.`}
        </p>
      {/if}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre
        tabindex="0"
        role="group"
        aria-label="Text">{#each shown.lines as { kind, text }, index (index)}<span class={kind}
            ><span aria-hidden="true" class="mark">{MARKS[kind]}</span><span class="visually-hidden"
              >{SPOKEN[kind]}</span
            >{text}
</span>{/each}</pre>
    {/if}
  {:catch error}
    <p role="alert">{error instanceof Error ? error.message : 'The files could not be read'}</p>
  {/await}
</div>

<style>
  .files {
    display: flex;
    flex-direction: column;
    gap: 14px;
    height: 100%;
    padding: 18px 20px;
    overflow: auto;
  }

  table {
    border-collapse: collapse;
    font-size: 14px;
  }

  td,
  th {
    padding: 5px 14px 5px 0;
    text-align: left;
    font-weight: 400;
    overflow-wrap: anywhere;
  }

  thead th {
    font-weight: 600;
  }

  tbody th {
    width: 70px;
    color: var(--text-soft);
  }

  tbody tr {
    border-top: 1px solid var(--line);
  }

  p {
    margin: 0;
  }

  pre {
    flex: 1;
    min-height: 120px;
    margin: 0;
    padding: 10px 0;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--surface);
    font-size: 13px;
    line-height: 1.5;
  }

  pre > span {
    display: block;
    width: max-content;
    min-width: 100%;
    padding: 0 12px 0 8px;
  }

  .mark {
    display: inline-block;
    width: 1.6em;
    text-align: center;
    color: var(--text-soft);
  }

  .added {
    background: var(--accent-tint);
  }

  .removed {
    background: var(--ember-tint);
  }
</style>
