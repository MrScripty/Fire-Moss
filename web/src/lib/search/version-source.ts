/** Finds versions by a name that the file no longer has, and by what was noted on them. */
import { isFileLike, type FileLike, type Item } from '../board/items';
import type { Workspace } from '../workspace.svelte';
import type { Entry, Source } from './search';

export function versionSource(workspace: Workspace): Source {
  /** An item that changes is replaced, so what was found in it once stays true. */
  const known = new WeakMap<Item, Entry[]>();

  function entriesFor(file: FileLike): Entry[] {
    return file.versions.flatMap((version, index): Entry[] => {
      // The name on the board is found with the item itself.
      const text = [version.name === file.name ? '' : version.name, version.remark]
        .filter(Boolean)
        .join('\n');
      if (!text) return [];
      return [
        {
          key: `version ${file.id} ${version.id}`,
          kind: `Version ${index + 1} of ${file.name}`,
          icon: 'versions',
          text,
          at: () => workspace.items.get(file.gallery ?? '') ?? workspace.items.get(file.id) ?? null,
          open: () => {
            workspace.pick(file.id);
            workspace.lookAtVersion(file.id, version.id);
          },
        },
      ];
    });
  }

  return {
    *entries() {
      for (const item of workspace.items.values()) {
        let entries = known.get(item);
        if (!entries) {
          const files = item.type === 'gallery' ? item.members : isFileLike(item) ? [item] : [];
          known.set(item, (entries = files.flatMap(entriesFor)));
        }
        yield* entries;
      }
    },
  };
}
