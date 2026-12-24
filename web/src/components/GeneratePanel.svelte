<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import { makeImage, speak, writeText, type Work } from '../lib/pumas/api';
  import { fileName, itemText } from '../lib/save';
  import { messageOf } from '../lib/workspace.svelte';
  import Icon from './Icon.svelte';

  const { onClose }: { onClose: () => void } = $props();
  const workspace = getWorkspace();
  const { board, camera, pumas, selection } = workspace;

  const KINDS: { work: Work; name: string; action: string; hint: string }[] = [
    { work: 'text', name: 'Text', action: 'Write', hint: 'A checklist for planning a picnic' },
    {
      work: 'image',
      name: 'Picture',
      action: 'Make picture',
      hint: 'A mossy log in morning light, pen and ink',
    },
    { work: 'speech', name: 'Speech', action: 'Speak', hint: 'The words to say out loud' },
  ];
  const SHAPES = [
    { name: 'Square', width: 1024, height: 1024 },
    { name: 'Landscape', width: 1216, height: 832 },
    { name: 'Portrait', width: 832, height: 1216 },
    { name: 'Small square', width: 512, height: 512 },
  ];
  const PUBLISHED_AT = 'https://mrscripty.github.io';
  /** How often generated text is added, so that others get fewer, larger updates. */
  const WRITE_MS = 120;
  const MAX_CONTEXT = 20_000;

  const base = import.meta.env.BASE_URL;
  const command =
    location.origin === PUBLISHED_AT
      ? 'python3 pumas-bridge.py'
      : `python3 pumas-bridge.py --allow-origin ${location.origin}`;

  let work = $state<Work>('text');
  let prompt = $state('');
  let shape = $state(0);
  let useSelection = $state(true);
  let chosen = $state<Partial<Record<Work, string>>>({});
  let address = $state(pumas.address);
  let problem = $state('');

  const kind = $derived(KINDS.find((entry) => entry.work === work)!);
  const models = $derived(pumas.modelsFor(work));
  const model = $derived(models.find(({ id }) => id === chosen[work])?.id ?? models[0]?.id ?? '');
  const context = $derived(
    [...selection]
      .map((id) => workspace.items.get(id))
      .map((item) => (item ? itemText(item) : ''))
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_CONTEXT),
  );

  async function connect() {
    problem = '';
    try {
      await pumas.connect(address);
      address = pumas.address;
    } catch (error) {
      problem = messageOf(error, 'Could not connect to Pumas');
    }
  }

  async function generate(event: SubmitEvent) {
    event.preventDefault();
    if (!model || !prompt.trim() || pumas.working) return;
    problem = '';
    try {
      if (work === 'text') await write();
      else {
        const file = await pumas.run(work, (at, signal) =>
          work === 'image'
            ? makeImage(at, { model, prompt, ...size() }, signal)
            : speak(at, { model, input: prompt }, signal),
        );
        if (!file) return;
        const name = fileName(prompt.slice(0, 50)) || kind.name;
        const extension = file.type === 'image/png' ? 'png' : 'wav';
        const { x, y } = camera.center;
        await workspace.addFiles(
          [new File([file], `${name}.${extension}`, { type: file.type })],
          x,
          y,
        );
      }
    } catch (error) {
      problem = messageOf(error, 'Pumas could not do that');
    }
  }

  function size() {
    const { width, height } = SHAPES[shape]!;
    return { width, height };
  }

  /** Writes into a new note while the text arrives, for everyone to see. */
  async function write() {
    const request = { model, prompt, context: useSelection ? context : '' };
    let note: string | null = null;
    let pending = '';
    const flush = () => {
      if (!pending) return;
      if (!note) {
        const { x, y } = camera.center;
        board.checkpoint();
        note = board.add({
          type: 'note',
          tone: 'paper',
          text: '',
          ...{ x: x - 180, y: y - 120, w: 360, h: 180 },
        });
        workspace.writing = note;
        workspace.select([note]);
      }
      // Deleting the note is a way to say that this was enough.
      if (!board.appendText(note, pending)) pumas.stop();
      pending = '';
    };
    const timer = setInterval(flush, WRITE_MS);
    try {
      await pumas.run('text', (at, signal) =>
        writeText(at, request, (piece) => (pending += piece), signal),
      );
    } finally {
      clearInterval(timer);
      flush();
      board.checkpoint();
      workspace.writing = null;
    }
  }
</script>

<aside class="panel" aria-labelledby="generate-title">
  <header>
    <h2 id="generate-title">Generate with Pumas</h2>
    <button class="icon-button" aria-label="Close" onclick={onClose}><Icon name="close" /></button>
  </header>

  {#if !pumas.connected}
    <p>
      Pumas Library runs AI models on your own computer. Browsers keep websites away from programs
      on your computer, so a small helper passes requests along.
    </p>
    <ol>
      <li>Start Pumas Library and load a model in it.</li>
      <li>
        Download <a href="{base}pumas-bridge.py" download="pumas-bridge.py">the helper</a>. It needs
        Python, and you can read what it does.
      </li>
      <li>
        Run it where you saved it:
        <code>{command}</code>
      </li>
      <li>Connect, and allow access if the browser asks.</li>
    </ol>
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      <details>
        <summary>Address</summary>
        <label class="field">
          <span class="visually-hidden">Address of the helper</span>
          <input bind:value={address} inputmode="url" spellcheck="false" />
        </label>
      </details>
      {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
      <button class="button primary" disabled={pumas.connecting}>
        {pumas.connecting ? 'Connecting' : 'Connect to Pumas'}
      </button>
    </form>
  {:else}
    <form onsubmit={generate}>
      <fieldset disabled={pumas.working !== null}>
        <legend class="visually-hidden">What to make</legend>
        {#each KINDS as entry (entry.work)}
          <label class="kind">
            <input type="radio" name="work" value={entry.work} bind:group={work} />
            {entry.name}
          </label>
        {/each}
      </fieldset>

      {#if models.length === 0}
        <p>Pumas has no model loaded for this. Load one in Pumas Library, then look again.</p>
      {:else}
        <label class="field">
          <span>Model</span>
          <select value={model} onchange={(event) => (chosen[work] = event.currentTarget.value)}>
            {#each models as { id } (id)}<option>{id}</option>{/each}
          </select>
        </label>
        <label class="field">
          <span>{work === 'speech' ? 'What to say' : 'What to make'}</span>
          <textarea bind:value={prompt} rows="4" maxlength="4000" placeholder={kind.hint}
          ></textarea>
        </label>
        {#if work === 'image'}
          <label class="field">
            <span>Size</span>
            <select bind:value={shape}>
              {#each SHAPES as { name, width, height }, index (name)}
                <option value={index}>{name}, {width} × {height}</option>
              {/each}
            </select>
          </label>
        {:else if work === 'text' && context}
          <label class="check">
            <input type="checkbox" bind:checked={useSelection} />
            Let the model read the selected notes
          </label>
        {/if}
      {/if}
      {#if problem}<p class="problem" role="alert">{problem}</p>{/if}

      <div class="actions">
        {#if pumas.working}
          <span role="status">Working on it</span>
          <button type="button" class="button" onclick={() => pumas.stop()}>Stop</button>
        {:else}
          {#if models.length > 0}
            <button class="button primary" disabled={!prompt.trim()}>{kind.action}</button>
          {/if}
          <button type="button" class="button" disabled={pumas.connecting} onclick={connect}>
            Look for models
          </button>
        {/if}
      </div>
      <p class="fine">
        The prompt goes to Pumas on this computer only. The result is added to the board, where
        everyone can see it.
      </p>
    </form>
  {/if}
</aside>

<style>
  aside {
    position: absolute;
    right: 16px;
    top: 80px;
    width: min(340px, calc(100vw - 32px));
    max-height: calc(100% - 170px);
    padding: 14px 18px 18px;
    overflow-y: auto;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 -8px 6px 0;
  }

  h2 {
    margin: 0;
    font-size: 1.15rem;
  }

  form {
    display: grid;
    gap: 14px;
  }

  p {
    margin: 0;
  }

  ol {
    display: grid;
    gap: 8px;
    margin: 12px 0 16px;
    padding-left: 20px;
  }

  a {
    color: var(--seta-deep);
  }

  code {
    display: block;
    margin-top: 4px;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--lichen-deep);
    font-size: 12.5px;
    overflow-wrap: anywhere;
    user-select: all;
  }

  summary {
    cursor: pointer;
    font-weight: 600;
  }

  fieldset {
    display: flex;
    gap: 4px;
    margin: 0;
    padding: 4px;
    border: 0;
    border-radius: 10px;
    background: var(--lichen-deep);
  }

  .kind {
    flex: 1;
    padding: 6px;
    border-radius: 7px;
    text-align: center;
    font-weight: 600;
    cursor: pointer;
  }

  .kind input {
    position: absolute;
    opacity: 0;
  }

  .kind:has(:checked) {
    background: var(--ink);
    color: var(--lichen);
  }

  .kind:has(:focus-visible) {
    outline: 2px solid var(--seta);
    outline-offset: 2px;
  }

  textarea,
  select {
    width: 100%;
    border: 1.5px solid var(--edge);
    border-radius: 8px;
    padding: 8px 10px;
    background: #fff;
    color: inherit;
    font: inherit;
    resize: vertical;
  }

  .check {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .problem {
    color: var(--seta);
  }

  .fine {
    font-size: 13px;
    color: var(--ink-soft);
  }

  @media (max-width: 640px) {
    aside {
      top: 128px;
      max-height: calc(100% - 270px);
    }
  }
</style>
