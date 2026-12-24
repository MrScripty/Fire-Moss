<!-- Lets the person who runs Pumas lend it to the board, and shows what others do with it. -->
<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import type { Job } from '../../lib/offers/host';
  import { MAX_OFFERED } from '../../lib/offers/messages';
  import { SIZES } from '../../lib/pumas/orders';

  const { offers } = getWorkspace();
  const WHAT = { text: 'Text', image: 'Picture', speech: 'Speech' } as const;

  const ticked = $derived(offers.names.filter((name) => offers.isTicked(name)));

  function about({ order, model }: Job): string {
    if (order.work !== 'image') return model;
    const { width, height } = SIZES[order.size];
    return `${model}, ${width} × ${height}`;
  }
</script>

{#snippet models()}
  <fieldset>
    <legend class="visually-hidden">Models to offer</legend>
    {#each offers.names as name (name)}
      <label>
        <input
          type="checkbox"
          checked={offers.isTicked(name)}
          onchange={(event) => offers.tick(name, event.currentTarget.checked)}
        />
        {name}
      </label>
    {/each}
  </fieldset>
  {#if ticked.length > MAX_OFFERED}
    <p class="fine">Only the first {MAX_OFFERED} that are ticked can be offered.</p>
  {/if}
{/snippet}

<section class={{ on: offers.on }}>
  {#if offers.on}
    <h3>
      <span class="light" aria-hidden="true"></span> Others can use your models
    </h3>
    {#if offers.jobs.length === 0}
      <p class="fine">Nobody is using them right now.</p>
    {:else}
      <ul aria-label="Requests from others">
        {#each offers.jobs as { job, running } (job)}
          <li>
            <div class="job">
              <span>
                <strong>{WHAT[job.order.work]} for {job.name}</strong>
                <span class="fine">{running ? 'Working on it' : 'Waiting'}, {about(job)}</span>
              </span>
              <button
                class="button"
                aria-label="Stop {WHAT[job.order.work].toLowerCase()} for {job.name}"
                onclick={() => offers.end(job)}
              >
                Stop
              </button>
            </div>
            <blockquote>{job.order.prompt}</blockquote>
            {#if job.order.work === 'text' && job.order.context}
              <details>
                <summary>Notes that go with it</summary>
                <blockquote>{job.order.context}</blockquote>
              </details>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if offers.failure}<p class="problem" role="status">{offers.failure}</p>{/if}
    <button class="button stop" onclick={() => offers.stop()}>Stop offering</button>
    <details>
      <summary>Models offered: {offers.offered.length}</summary>
      {@render models()}
    </details>
  {:else}
    <details>
      <summary>Let others use your models</summary>
      <p>
        Everyone who can edit this board can then generate with the models you tick. What they ask
        for runs on this computer, one request at a time, and you can read it. Yours always go
        first.
      </p>
      {#if offers.names.length === 0}
        <p>Pumas has no model loaded to offer.</p>
      {:else}
        {@render models()}
      {/if}
      <button class="button" disabled={ticked.length === 0} onclick={() => offers.start()}>
        Offer to this board
      </button>
      <p class="fine">It ends when you stop it, or leave or reload this page.</p>
    </details>
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 10px;
    margin-top: 16px;
    border-top: 1px solid var(--line);
    padding-top: 14px;
  }

  section.on {
    margin: 4px 0 16px;
    border-top: 0;
    border-bottom: 1px solid var(--line);
    padding: 0 0 16px;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .light {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ember);
  }

  p {
    margin: 0;
    font-size: 14px;
  }

  summary {
    cursor: pointer;
    font-size: 14px;
    font-weight: 550;
  }

  fieldset {
    display: grid;
    gap: 6px;
    margin: 0;
    border: 0;
    padding: 0;
  }

  label {
    display: flex;
    gap: 8px;
    align-items: baseline;
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  ul {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    gap: 6px;
  }

  .job {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }

  .job strong {
    display: block;
    font-size: 14px;
    font-weight: 550;
  }

  .job > span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .job .button {
    flex: none;
    height: 30px;
  }

  blockquote {
    max-height: 84px;
    margin: 0;
    border-radius: 9px;
    padding: 7px 10px;
    overflow-y: auto;
    background: var(--sunken);
    font-size: 13.5px;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .stop {
    justify-self: start;
  }

  .problem {
    color: var(--ember);
    overflow-wrap: anywhere;
  }

  .fine {
    font-size: 13px;
    color: var(--text-soft);
  }

  /* Last, because it adds to what the elements say for themselves. */
  details > :global(* + *) {
    margin-top: 10px;
  }
</style>
