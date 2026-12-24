<script lang="ts">
  import { lastActivity, opening, type Thread } from '../../lib/comments/thread';
  import { ago, placeName } from '../../lib/comments/words';
  import { getWorkspace } from '../../lib/context';

  /** A thread in a list. Goes to its place. */
  const { thread }: { thread: Thread } = $props();
  const { comments } = getWorkspace();

  const first = $derived(opening(thread));
  const replies = $derived(thread.messages.filter(({ deleted }) => !deleted).length - 1);
  const item = $derived(comments.target(thread.anchor)?.item ?? null);
  const unread = $derived(comments.unread.has(thread.id));
</script>

<button
  class={['entry', { unread }]}
  aria-current={comments.openId === thread.id}
  onclick={() => comments.open(thread.id)}
>
  <span class="head">
    <span class="dot" style:background={first.color}></span>
    <strong>{first.name}</strong>
    <span class="soft">{ago(lastActivity(thread), comments.now)}</span>
    {#if unread}<span class="new">New</span>{/if}
  </span>
  <span class="words">{first.text}</span>
  <span class="soft where">
    {placeName(thread.anchor, item, thread.about)}{#if replies > 0}, {replies === 1
        ? '1 reply'
        : `${replies} replies`}{/if}
  </span>
</button>

<style>
  .entry {
    display: grid;
    gap: 2px;
    width: 100%;
    border: 0;
    border-radius: 10px;
    padding: 9px 10px;
    background: none;
    font-size: 14.5px;
    text-align: left;
  }

  .entry:hover {
    background: var(--hover);
  }

  .entry[aria-current='true'] {
    background: var(--accent-tint);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .dot {
    width: 9px;
    height: 9px;
    flex: none;
    border-radius: 50%;
  }

  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }

  .soft {
    font-size: 13px;
    color: var(--text-soft);
  }

  .head .soft {
    flex: none;
  }

  .new {
    margin-left: auto;
    border-radius: 8px;
    padding: 0 7px;
    background: var(--accent);
    font-size: 12px;
    font-weight: 600;
    color: var(--on-accent);
  }

  .words {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }

  .where {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
