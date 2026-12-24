<script lang="ts">
  import { getWorkspace } from '../lib/context';

  /** Stays for as long as it is true: whoever reads this is cut off from the others. */
  const workspace = getWorkspace();
  const shown = $derived(workspace.outdated && workspace.people.others.size === 0);
</script>

<div class="place" role="alert">
  {#if shown}
    <div class="panel">
      <strong>Your link to this board was replaced</strong>
      <p>
        You no longer see what others change{workspace.canEdit
          ? ', and they do not see what you change'
          : ''}. To join them again, ask someone on the board for the new link. Your copy stays in
        this browser.
      </p>
    </div>
  {/if}
</div>

<style>
  .place {
    position: absolute;
    top: 76px;
    left: 50%;
    width: min(460px, calc(100vw - 32px));
    transform: translateX(-50%);
  }

  .panel {
    padding: 12px 16px 14px;
    border-color: var(--tone-ember-edge);
    background: var(--ember-tint);
    font-size: 14px;
  }

  strong {
    font-weight: 600;
    color: var(--ember);
  }

  p {
    margin: 4px 0 0;
  }

  @media (max-width: 640px) {
    .place {
      top: 128px;
    }
  }
</style>
