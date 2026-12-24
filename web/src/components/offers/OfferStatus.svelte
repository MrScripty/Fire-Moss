<!-- Always in view while others can use this computer, whatever else is open. -->
<script lang="ts">
  import { getWorkspace } from '../../lib/context';

  const { onOpen, panelOpen }: { onOpen: () => void; panelOpen: boolean } = $props();
  const { offers } = getWorkspace();
  const DOING = { text: 'Writing', image: 'Making a picture', speech: 'Speaking' } as const;

  const status = $derived.by(() => {
    const running = offers.jobs.find((each) => each.running)?.job;
    const waiting = offers.jobs.length - (running ? 1 : 0);
    const queue = waiting > 0 ? `, ${waiting} waiting` : '';
    if (running) return `${DOING[running.order.work]} for ${running.name}${queue}`;
    const count = offers.offered.length;
    return `Offering ${count} ${count === 1 ? 'model' : 'models'}${queue}`;
  });
</script>

{#if offers.on}
  <div class={['offer panel', { doubled: panelOpen }]}>
    <button class="open" title="Show what others ask for" onclick={onOpen}>
      <span class={['light', { working: offers.jobs.length > 0 }]} aria-hidden="true"></span>
      <span class="words">{status}</span>
    </button>
    <span class="visually-hidden" role="status">{status}</span>
    <button class="button" onclick={() => offers.stop()}>Stop offering</button>
  </div>
{/if}

<style>
  .offer {
    position: absolute;
    left: 16px;
    top: 80px;
    display: flex;
    align-items: center;
    max-width: min(340px, calc(100vw - 32px));
    padding: 4px;
  }

  .open {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    height: 32px;
    border: 0;
    border-radius: 9px;
    padding: 0 12px;
    background: none;
    font-size: 14px;
  }

  .open:hover {
    background: var(--hover);
  }

  .words {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .light {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ember);
  }

  .working {
    animation: beat 1.6s ease-in-out infinite;
  }

  @keyframes beat {
    50% {
      opacity: 0.3;
    }
  }

  .button {
    flex: none;
    height: 32px;
  }

  @media (max-width: 640px) {
    .offer {
      top: 128px;
    }
    /* The panel lies over it here, and says the same at its top. */
    .doubled {
      display: none;
    }
  }
</style>
