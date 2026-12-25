<script lang="ts" module>
  export interface Question {
    title: string;
    words: string;
    /** Beside going on with editing, which is always possible. */
    choices: { name: string; primary?: boolean; run: () => void }[];
  }
</script>

<script lang="ts">
  /** Asks something before going on. */
  const { question, onDone }: { question: Question; onDone: () => void } = $props();

  let next: (() => void) | undefined;
  const open = (dialog: HTMLDialogElement) => dialog.showModal();
</script>

<dialog
  class="panel"
  aria-labelledby="question"
  {@attach open}
  onclose={() => {
    onDone();
    next?.();
  }}
>
  <h2 id="question">{question.title}</h2>
  <p>{question.words}</p>
  <form method="dialog">
    <button class="button">Go on editing</button>
    <!-- svelte-ignore a11y_autofocus -->
    {#each question.choices as { name, primary, run } (name)}
      <button class={['button', { primary }]} autofocus={primary} onclick={() => (next = run)}>
        {name}
      </button>
    {/each}
  </form>
</dialog>

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }

  /* Apart from the ways to go on. */
  .button:first-child {
    margin-right: auto;
  }
</style>
