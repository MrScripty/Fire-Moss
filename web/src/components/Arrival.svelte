<script lang="ts">
  import { getWorkspace } from '../lib/context';

  /**
   * Goes to the area that a link leads to. A new member receives the board from
   * others, so it may take a while to appear.
   */
  const workspace = getWorkspace();
  const { items } = workspace;
  /** How long an area may be missing once there is something on the board. */
  const PATIENCE_MS = 12_000;

  const area = $derived(workspace.destination ? items.get(workspace.destination) : undefined);
  const waiting = $derived(workspace.destination !== null && items.size > 0 && !area);

  $effect(() => {
    if (!area) return;
    workspace.show(area);
    workspace.destination = null;
  });

  $effect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      workspace.destination = null;
      workspace.notify(
        'The area that the link leads to is not here. It may have been deleted, or nobody who has it is online.',
        'error',
      );
    }, PATIENCE_MS);
    return () => clearTimeout(timer);
  });
</script>
