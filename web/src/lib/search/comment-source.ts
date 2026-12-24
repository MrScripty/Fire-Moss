/** Finds comments by anything that was written in them, answers included. */
import type { Comments } from '../comments/comments.svelte';
import type { Thread } from '../comments/thread';
import type { Entry, Source } from './search';

export function commentSource(comments: Comments): Source {
  /** A thread that changes is replaced, as items are. */
  const known = new WeakMap<Thread, Entry>();

  function entryFor({ id, messages, resolved }: Thread): Entry {
    const written = messages.filter(({ deleted }) => !deleted);
    const by = written[0]?.name ?? '';
    return {
      key: `comment ${id}`,
      kind: `${resolved ? 'Resolved comment' : 'Comment'} by ${by}`,
      icon: 'comment',
      text: written.map(({ text }) => text).join('\n'),
      at: () => {
        const thread = comments.threads.get(id);
        if (!thread) return null;
        const { x, y, area } = comments.locate(thread);
        return area ?? { x, y, w: 0, h: 0 };
      },
      open: () => comments.open(id),
    };
  }

  return {
    *entries() {
      for (const thread of comments.sorted) {
        let entry = known.get(thread);
        if (!entry) known.set(thread, (entry = entryFor(thread)));
        yield entry;
      }
    },
  };
}
