<script lang="ts">
  import { untrack } from 'svelte';
  import { onCourse } from '../lib/canvas/flight';
  import { getWorkspace } from '../lib/context';

  /** What it means for us that someone else is presenting. */
  const workspace = getWorkspace();
  const { camera, people, presenting } = workspace;

  /** Presenters whose invitation was turned down, until they present again. */
  let declined = $state.raw<ReadonlySet<string>>(new Set());

  const invitation = $derived.by(() => {
    // One question at a time.
    if (presenting.active || workspace.comments.invited) return null;
    const found = [...people.others].find(
      ([peer, person]) =>
        person.presenting?.inviting && !declined.has(peer) && workspace.following !== peer,
    );
    return found ? { peer: found[0], name: found[1].user.name } : null;
  });

  $effect(() => people.set('following', workspace.following));

  $effect(() => {
    const still = [...declined].filter((peer) => people.others.get(peer)?.presenting);
    if (still.length < declined.size) declined = new Set(still);
  });

  // Whoever moves the board by any means steps out of the presentation.
  $effect(() => {
    void [camera.x, camera.y, camera.zoom];
    untrack(() => {
      const presenter = workspace.following && people.others.get(workspace.following);
      if (presenter && presenter.presenting && !onCourse(camera)) workspace.following = null;
    });
  });

  /** Whoever began to follow a presentation stops with it. */
  let attended: string | null = null;
  let before: string | null = null;
  $effect(() => {
    const { following } = workspace;
    const presenter = following ? people.others.get(following) : undefined;
    if (following !== before) attended = presenter?.presenting ? following : null;
    before = following;
    if (!attended || !presenter || presenter.presenting) return;
    attended = null;
    workspace.following = null;
    workspace.notify(`${presenter.user.name} has finished presenting`);
  });
</script>

{#if invitation}
  <div class={['invitation panel', { lower: workspace.following }]} role="status">
    <span>{invitation.name} is presenting</span>
    <button class="button primary" onclick={() => (workspace.following = invitation.peer)}>
      Follow
    </button>
    <button class="button" onclick={() => (declined = new Set([...declined, invitation.peer]))}>
      Not now
    </button>
  </div>
{/if}

<style>
  .invitation {
    position: absolute;
    left: 50%;
    top: 80px;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: calc(100vw - 16px);
    padding: 6px 6px 6px 16px;
    transform: translateX(-50%);
  }

  /* Below the note that says who is followed. */
  .lower {
    top: 132px;
  }

  span {
    margin-right: 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .button {
    height: 32px;
  }

  @media (max-width: 640px) {
    .invitation {
      top: 128px;
    }
    .lower {
      top: 180px;
    }
  }
</style>
