<script lang="ts">
  import type { DropChoice } from '../../lib/versions/drop';
  import Icon from '../Icon.svelte';

  /** Two places to let go of a file that is dragged over another. */
  const { choice }: { choice: DropChoice } = $props();
  const inGallery = $derived(choice.beside.type === 'gallery');
</script>

<div
  class="halves"
  role="status"
  style:transform="translate({choice.rect.x}px, {choice.rect.y}px)"
  style:width="{choice.rect.w}px"
  style:height="{choice.rect.h}px"
>
  <div class={{ chosen: choice.half === 'version' }}>
    <Icon name="versions" />
    <strong>New version</strong>
    <span>of {choice.file.name}</span>
  </div>
  <div class={{ chosen: choice.half === 'gallery' }}>
    <Icon name="separate" />
    <strong>Add to gallery</strong>
    <span>{inGallery ? 'next to the others' : 'show both together'}</span>
  </div>
</div>

<style>
  .halves {
    position: absolute;
    left: 0;
    top: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    overflow: hidden;
    border: 2px solid var(--accent);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--lift);
    pointer-events: none;
  }

  .halves > div {
    display: grid;
    align-content: center;
    justify-items: center;
    min-width: 0;
    padding: 6px 10px;
    font-size: 14px;
    text-align: center;
  }

  .halves > div + div {
    border-left: 1px solid var(--line);
  }

  .chosen {
    background: var(--accent);
    color: var(--on-accent);
  }

  strong {
    font-weight: 600;
  }

  span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
  }
</style>
