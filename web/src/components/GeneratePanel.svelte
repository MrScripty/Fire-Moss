<script lang="ts">
  import { getWorkspace } from '../lib/context';
  import { RELEASES } from '../lib/keeper/api';
  import { choicesFor, pick, type Lender } from '../lib/offers/choices';
  import type { Work } from '../lib/pumas/api';
  import {
    carryOut,
    MAX_CONTEXT,
    MAX_PROMPT,
    SIZE_NAMES,
    SIZES,
    type Order,
    type SizeName,
  } from '../lib/pumas/orders';
  import { fileName, itemText } from '../lib/save';
  import { messageOf } from '../lib/workspace.svelte';
  import Icon from './Icon.svelte';
  import OfferModels from './offers/OfferModels.svelte';

  const { onClose }: { onClose: () => void } = $props();
  const workspace = getWorkspace();
  const { board, camera, offers, pumas, selection } = workspace;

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
  const PUBLISHED_AT = 'https://mrscripty.github.io';
  /** How often generated text is added, so that others get fewer, larger updates. */
  const WRITE_MS = 120;

  const base = import.meta.env.BASE_URL;
  const command =
    location.origin === PUBLISHED_AT
      ? 'python3 pumas-bridge.py'
      : `python3 pumas-bridge.py --allow-origin ${location.origin}`;

  let work = $state<Work>('text');
  let prompt = $state('');
  let size = $state<SizeName>('square');
  let useSelection = $state(true);
  let chosen = $state<Partial<Record<Work, string>>>({});
  let address = $state(pumas.address);
  let problem = $state('');
  let unconnected = $state('');

  const kind = $derived(KINDS.find((entry) => entry.work === work)!);
  const own = $derived(pumas.connected ? pumas.modelsFor(work) : []);
  const choices = $derived(choicesFor(work, own, offers.lenders));
  const choice = $derived(pick(choices, chosen[work]));
  // What is shown stays chosen, whoever comes and goes.
  $effect(() => {
    if (choice) chosen[work] = choice.key;
  });
  const busy = $derived(pumas.working !== null || offers.asking !== null);
  const progress = $derived.by(() => {
    const { asking } = offers;
    if (!asking)
      return pumas.guest ? 'Waiting for someone else’s request to finish' : 'Working on it';
    if (asking.fetching) return `Getting it from ${asking.name}`;
    if (asking.place === null) return `Asking ${asking.name}`;
    if (asking.place > 0) return `Number ${asking.place} in line for ${asking.name}’s computer`;
    return `${asking.name}’s computer is working on it`;
  });
  const context = $derived(
    [...selection]
      .map((id) => workspace.items.get(id))
      .map((item) => (item ? itemText(item) : ''))
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_CONTEXT),
  );

  async function connect() {
    unconnected = '';
    const first = !pumas.connected;
    try {
      await pumas.connect(address);
      address = pumas.address;
      // Whoever sets up their own models wants to use them.
      if (first) chosen = {};
    } catch (error) {
      unconnected = messageOf(error, 'Could not connect to Pumas');
    }
  }

  /** Has the chosen model do it, wherever it runs. Resolves to null for text, or when stopped. */
  function make(order: Order, onText: (piece: string) => void): Promise<Blob | null> {
    const { model, from } = choice!;
    if (from) return offers.ask(from, model, order, onText);
    return pumas.run(order.work, (at, signal) => carryOut(at, model, order, onText, signal));
  }

  function stop() {
    pumas.stop();
    offers.cancel();
  }

  async function generate(event: SubmitEvent) {
    event.preventDefault();
    if (!choice || !prompt.trim() || busy) return;
    problem = '';
    try {
      if (work === 'text') await write();
      else {
        const order: Order = work === 'image' ? { work, prompt, size } : { work, prompt };
        const file = await make(order, () => {});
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

  /** Writes into a new note while the text arrives, for everyone to see. */
  async function write() {
    const order: Order = { work: 'text', prompt, context: useSelection ? context : '' };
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
      if (!board.appendText(note, pending)) stop();
      pending = '';
    };
    const timer = setInterval(flush, WRITE_MS);
    try {
      await make(order, (piece) => (pending += piece));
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

  {#if !pumas.connected && offers.lenders.length === 0}
    {#if problem}<p class="problem lost" role="alert">{problem}</p>{/if}
    {@render steps()}
    <p class="fine others">
      Someone else on this board can also offer their models to everyone. They would show up here.
    </p>
  {:else}
    <!-- What others do with this computer comes before one's own work. -->
    {#if offers.on}<OfferModels />{/if}
    <form onsubmit={generate}>
      <fieldset class="segments" disabled={busy}>
        <legend class="visually-hidden">What to make</legend>
        {#each KINDS as entry (entry.work)}
          <label>
            <input type="radio" name="work" value={entry.work} bind:group={work} />
            {entry.name}
          </label>
        {/each}
      </fieldset>

      {#if choices.length === 0}
        <p>
          {pumas.connected
            ? 'Pumas has no model loaded for this. Load one in Pumas Library, then look again.'
            : 'Nobody here offers a model for this.'}
        </p>
      {:else}
        <div class="model">
          <label class="field">
            <span>Model</span>
            <select
              value={choice?.key ?? ''}
              disabled={busy}
              aria-describedby={choice?.from ? 'generate-where' : undefined}
              onchange={(event) => (chosen[work] = event.currentTarget.value)}
            >
              {#if !choice}<option value="" disabled>Choose a model</option>{/if}
              {#if offers.lenders.length === 0}
                {@render options(null)}
              {:else}
                {#if own.length > 0}
                  <optgroup label="On this computer">{@render options(null)}</optgroup>
                {/if}
                {#each offers.lenders as lender (lender.peer)}
                  {#if choices.some(({ from }) => from?.peer === lender.peer)}
                    <optgroup label="On {lender.name}’s computer">
                      {@render options(lender)}
                    </optgroup>
                  {/if}
                {/each}
              {/if}
            </select>
          </label>
          {#if choice?.from}
            <p class="where" id="generate-where">
              <strong>On {choice.from.name}’s computer.</strong>
              {choice.from.name} can read what you write here{work === 'text' &&
              context &&
              useSelection
                ? ' and the selected notes that go with it'
                : ''}.
            </p>
          {/if}
        </div>
        <label class="field">
          <span>{work === 'speech' ? 'What to say' : 'What to make'}</span>
          <textarea bind:value={prompt} rows="4" maxlength={MAX_PROMPT} placeholder={kind.hint}
          ></textarea>
        </label>
        {#if work === 'image'}
          <label class="field">
            <span>Size</span>
            <select bind:value={size}>
              {#each SIZE_NAMES as each (each)}
                <option value={each}>
                  {SIZES[each].name}, {SIZES[each].width} × {SIZES[each].height}
                </option>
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
      {#if pumas.connected && unconnected}<p class="problem" role="alert">{unconnected}</p>{/if}

      <div class="actions">
        {#if busy}
          <span role="status">{progress}</span>
          <button type="button" class="button" onclick={stop}>Stop</button>
        {:else}
          {#if choices.length > 0}
            <button class="button primary" disabled={!choice || !prompt.trim()}>
              {kind.action}
            </button>
          {/if}
          {#if pumas.connected}
            <button type="button" class="button" disabled={pumas.connecting} onclick={connect}>
              Look for models
            </button>
          {/if}
        {/if}
      </div>
      <p class="fine">
        {#if !choice?.from}The prompt goes to Pumas on this computer only.{/if}
        The result is added to the board, where everyone can see it.
      </p>
    </form>
    {#if pumas.connected && !offers.on}
      <OfferModels />
    {:else if !pumas.connected}
      <details class="own">
        <summary>Use models on your own computer</summary>
        {@render steps()}
      </details>
    {/if}
  {/if}
</aside>

{#snippet options(lender: Lender | null)}
  {#each choices.filter(({ from }) => from?.peer === lender?.peer) as { key, model } (key)}
    <option value={key}>{model}</option>
  {/each}
{/snippet}

{#snippet steps()}
  <p>
    Pumas Library runs AI models on your own computer. Browsers keep websites away from programs on
    your computer, so a small helper passes requests along.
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
  <p class="fine instead">
    <a href={RELEASES} target="_blank" rel="noreferrer">Fire Moss Keeper</a> can take the place of the
    helper. It is an app that needs no Python, and also keeps your boards online.
  </p>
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
    {#if unconnected}<p class="problem" role="alert">{unconnected}</p>{/if}
    <button class="button primary" disabled={pumas.connecting}>
      {pumas.connecting ? 'Connecting' : 'Connect to Pumas'}
    </button>
  </form>
{/snippet}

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
    font-size: 1.05rem;
    font-weight: 600;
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
    color: var(--accent);
  }

  code {
    display: block;
    margin-top: 4px;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--hover);
    font-size: 12.5px;
    overflow-wrap: anywhere;
    user-select: all;
  }

  summary {
    cursor: pointer;
    font-size: 14px;
    font-weight: 550;
  }

  textarea {
    resize: vertical;
  }

  .model {
    display: grid;
    gap: 8px;
  }

  .where {
    border-radius: 9px;
    padding: 8px 11px;
    background: var(--accent-tint);
    font-size: 13.5px;
    overflow-wrap: anywhere;
  }

  .where strong {
    font-weight: 600;
  }

  .own {
    margin-top: 16px;
    border-top: 1px solid var(--line);
    padding-top: 14px;
  }

  .own[open] > summary {
    margin-bottom: 10px;
  }

  .lost {
    margin-bottom: 12px;
  }

  .others {
    margin-top: 14px;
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
    color: var(--ember);
  }

  .instead {
    margin-bottom: 16px;
  }

  .fine {
    font-size: 13px;
    color: var(--text-soft);
  }

  @media (max-width: 640px) {
    aside {
      top: 128px;
      max-height: calc(100% - 270px);
    }
  }
</style>
