<script lang="ts">
  import type { Message } from '../../lib/comments/thread';
  import { ago, fullDates } from '../../lib/comments/words';
  import { getWorkspace } from '../../lib/context';
  import Icon from '../Icon.svelte';
  import Composer from './Composer.svelte';
  import Words from './Words.svelte';

  /** One comment or reply. */
  const { thread, message }: { thread: string; message: Message } = $props();
  const { comments } = getWorkspace();

  let mode = $state<'read' | 'edit' | 'delete'>('read');
  const mine = $derived(comments.canWrite && comments.isMine(message));
</script>

{#if message.deleted}
  <li class="gone">{message.name} deleted this</li>
{:else}
  <li>
    <div class="head">
      <span class="dot" style:background={message.color} aria-hidden="true"></span>
      <strong>{message.name}</strong>
      <time datetime={new Date(message.at).toISOString()} title={fullDates.format(message.at)}>
        {ago(message.at, comments.now)}{message.edited ? ', edited' : ''}
      </time>
      {#if mine && mode === 'read'}
        <span class="own">
          <button
            class="icon-button"
            aria-label="Edit this comment"
            title="Edit"
            onclick={() => (mode = 'edit')}
          >
            <Icon name="pen" size={15} />
          </button>
          <button
            class="icon-button"
            aria-label="Delete this comment"
            title="Delete"
            onclick={() => (mode = 'delete')}
          >
            <Icon name="trash" size={15} />
          </button>
        </span>
      {/if}
    </div>
    {#if mode === 'edit'}
      <Composer
        label="Edit the comment"
        hint="Say something"
        action="Save"
        text={message.text}
        focus
        onSend={(text) => {
          const saved = comments.edit(thread, message.id, text);
          if (saved) mode = 'read';
          return saved;
        }}
        onCancel={() => (mode = 'read')}
      />
    {:else}
      <Words text={message.text} />
      {#if mode === 'delete'}
        <div class="sure" role="group" aria-label="Delete this comment?">
          <span>Delete this for everyone?</span>
          <button class="button" onclick={() => (mode = 'read')}>Keep</button>
          <!-- svelte-ignore a11y_autofocus -->
          <button class="button" autofocus onclick={() => comments.remove(thread, message.id)}>
            Delete
          </button>
        </div>
      {/if}
    {/if}
  </li>
{/if}

<style>
  li {
    font-size: 14.5px;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 26px;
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

  time,
  .gone {
    font-size: 13px;
    color: var(--text-soft);
  }

  time {
    flex: none;
  }

  .own {
    display: flex;
    margin-left: auto;
    opacity: 0;
  }

  li:is(:hover, :focus-within) .own {
    opacity: 1;
  }

  @media (hover: none) {
    .own {
      opacity: 1;
    }
  }

  .own .icon-button {
    width: 26px;
    height: 26px;
    color: var(--text-soft);
  }

  .own .icon-button:hover {
    color: var(--text);
  }

  .sure {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    font-size: 13.5px;
  }

  .sure span {
    flex: 1;
  }

  .button {
    height: 30px;
    padding: 0 10px;
  }
</style>
