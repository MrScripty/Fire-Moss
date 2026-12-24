<script lang="ts">
  import { getWorkspace } from '../lib/context';

  /**
   * Stays for as long as it is true, also when someone else is here: others with
   * the old link can still meet, and would all work on a board that was left.
   */
  const workspace = getWorkspace();
</script>

{#if workspace.outdated}
  <div class="place panel" role="alert">
    <strong>Your link to this board was replaced</strong>
    <p>
      People with the new link carry on without you: you do not see what they change{workspace.canEdit
        ? ', and they do not see what you change'
        : ''}. To join them again, ask one of them for the new link. Your copy stays in this
      browser.
    </p>
  </div>
{/if}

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
