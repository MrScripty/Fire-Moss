<script lang="ts">
  import type { Point } from '../../lib/canvas/geometry';
  import { NEW } from '../../lib/comments/comments.svelte';
  import type { Thread } from '../../lib/comments/thread';
  import { caveat, placeName } from '../../lib/comments/words';
  import { getWorkspace } from '../../lib/context';
  import Icon from '../Icon.svelte';
  import Bubble from './Bubble.svelte';
  import Composer from './Composer.svelte';
  import Remark from './Remark.svelte';

  /** A thread, or without one a comment that is about to become one. */
  const { thread, at, from }: { thread: Thread | null; at: Point; from?: number } = $props();
  const workspace = getWorkspace();
  const { comments, people } = workspace;

  const key = $derived(thread?.id ?? NEW);
  const subject = $derived(thread ?? comments.draft);
  const item = $derived(subject ? (comments.target(subject.anchor)?.item ?? null) : null);
  const title = $derived(subject ? placeName(subject.anchor, item, subject.about) : '');
  const warning = $derived(thread && caveat(thread, item));
  /** The version it was made on, when another one is on the board now. */
  const earlier = $derived.by(() => {
    if (!thread || !item || !('versions' in item) || !('asset' in thread.anchor)) return null;
    const { asset } = thread.anchor;
    const at = asset === item.asset ? -1 : item.versions.findLastIndex((v) => v.asset === asset);
    return at < 0 ? null : { item: item.id, id: item.versions[at]!.id, number: at + 1 };
  });
  const alone = $derived(thread && item ? comments.alone : null);
  const covered = $derived(thread && comments.covers(thread, comments.locate(thread)));
  const isClip = $derived(item?.type === 'audio' || item?.type === 'video');

  let list: HTMLElement | undefined = $state();

  // Having it open on a page that can be seen counts as reading it.
  let visible = $state(document.visibilityState === 'visible');
  $effect(() => {
    if (thread && visible) comments.markRead([thread.id]);
  });

  const count = $derived(thread?.messages.length ?? 0);
  let before = 0;
  $effect(() => {
    // New replies come in at the end.
    if (before > 0 && count > before) list?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    before = count;
  });

  const remember = (text: string) => comments.unsent.set(key, text);
</script>

<svelte:document onvisibilitychange={() => (visible = document.visibilityState === 'visible')} />

<Bubble
  label={thread ? `Comment: ${title}` : 'New comment'}
  {at}
  {from}
  takeFocus={thread !== null}
  onClose={() => comments.close()}
>
  <header>
    <span class="where" {title}>{title}</span>
    {#if thread && comments.canWrite}
      <button
        class="icon-button"
        aria-label={thread.resolved ? 'Open again' : 'Resolve'}
        title={thread.resolved ? 'Open again' : 'Resolve'}
        onclick={() => {
          const resolved = !thread.resolved;
          comments.setResolved(thread.id, resolved);
          if (resolved) comments.close();
        }}
      >
        <Icon name={thread.resolved ? 'reopen' : 'check'} size={18} />
      </button>
    {/if}
    <button class="icon-button" aria-label="Close" title="Close" onclick={() => comments.close()}>
      <Icon name="close" size={18} />
    </button>
  </header>

  {#if thread}
    {#if thread.resolved}<p class="aside">Resolved by {thread.resolved.name}</p>{/if}
    {#if warning}<p class="aside" role="note">{warning}</p>{/if}
    {#if earlier}
      <button
        class="button earlier"
        onclick={() => workspace.lookAtVersion(earlier.item, earlier.id)}
      >
        <Icon name="versions" size={16} /> Look at version {earlier.number}
      </button>
    {/if}
    {#if covered}<p class="aside" role="note">Another item lies over this place.</p>{/if}

    {#if alone || (comments.canWrite && people.others.size > 0)}
      <div class="view">
        {#if alone}
          <span role="status">Only you see it like this</span>
          {#if isClip && alone.time !== null}
            <button class="button" onclick={() => comments.playAlone(!alone.playing)}>
              <Icon name={alone.playing ? 'pause' : 'play'} size={15} />
              {alone.playing ? 'Pause' : 'Play'}
            </button>
          {/if}
        {/if}
        {#if comments.canWrite && people.others.size > 0}
          <button
            class="button"
            title="Brings everyone on the board to this comment"
            onclick={() => comments.showEveryone(thread.id)}
          >
            <Icon name="people" size={16} /> Show everyone
          </button>
        {/if}
      </div>
    {/if}

    <ol bind:this={list}>
      {#each thread.messages as message (message.id)}
        <Remark thread={thread.id} {message} />
      {/each}
    </ol>
    {#if comments.canWrite}
      <Composer
        label="Reply"
        hint={thread.resolved ? 'Reply and open it again' : 'Reply'}
        action="Reply"
        text={comments.unsent.get(key)}
        onInput={remember}
        onSend={(text) => comments.reply(thread.id, text)}
      />
    {/if}
  {:else}
    <Composer
      label="Comment"
      hint="Say something about this"
      action="Comment"
      text={comments.unsent.get(key)}
      focus
      onInput={remember}
      onSend={(text) => comments.send(text)}
    />
  {/if}
</Bubble>

<style>
  header {
    display: flex;
    align-items: center;
    margin: -5px -5px 4px 0;
  }

  .where {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13.5px;
    font-weight: 550;
    color: var(--text-soft);
  }

  .icon-button {
    width: 30px;
    height: 30px;
    flex: none;
  }

  .aside {
    margin: 0 0 8px;
    font-size: 13.5px;
    color: var(--text-soft);
  }

  .earlier {
    height: 30px;
    margin-bottom: 10px;
    font-size: 13.5px;
  }

  .view {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
    font-size: 13.5px;
  }

  .view span {
    flex: 1 0 100%;
    color: var(--text-soft);
  }

  .view .button {
    height: 30px;
    padding: 0 10px;
    font-size: 13.5px;
  }

  ol {
    display: grid;
    gap: 10px;
    margin: 0 0 12px;
    padding: 0;
    list-style: none;
  }
</style>
