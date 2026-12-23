<script lang="ts">
  import { getWorkspace } from '../lib/context';

  const { camera, people } = getWorkspace();
</script>

{#each people.others as [peer, person] (peer)}
  {#if person.pointer}
    <div
      class="cursor"
      data-peer={peer}
      style:transform="translate({(person.pointer.x - camera.x) * camera.zoom}px, {(person.pointer
        .y -
        camera.y) *
        camera.zoom}px)"
      style:--color={person.user.color}
    >
      <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true">
        <path d="M2 2l5.4 16.5 3-7 7.2-2.3z" />
      </svg>
      <span>{person.user.name}</span>
    </div>
  {/if}
{/each}

<style>
  .cursor {
    position: absolute;
    left: -2px;
    top: -2px;
    pointer-events: none;
    transition: transform 70ms linear;
  }

  path {
    fill: var(--color);
    stroke: #fff;
    stroke-width: 1.6;
    stroke-linejoin: round;
  }

  span {
    position: absolute;
    left: 15px;
    top: 17px;
    padding: 1px 8px 2px;
    border-radius: 3px 10px 10px;
    background: var(--color);
    color: #fff;
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
