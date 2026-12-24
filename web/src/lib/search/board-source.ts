/** What can be found in the items on the board, and in its name. */
import type { FileLikeType, Item, ShapeItem } from '../board/items';
import { Sheet } from '../sheet/formula';
import type { Workspace } from '../workspace.svelte';
import type { Entry, Source } from './search';

const FILES: Record<FileLikeType, Pick<Entry, 'kind' | 'icon'>> = {
  image: { kind: 'Picture', icon: 'picture' },
  audio: { kind: 'Audio', icon: 'sound' },
  video: { kind: 'Video', icon: 'play' },
  model: { kind: '3D model', icon: 'cube' },
  file: { kind: 'File', icon: 'page' },
};

const SHAPES: Record<ShapeItem['shape'], string> = {
  rectangle: 'Rectangle',
  pill: 'Pill',
  ellipse: 'Ellipse',
  diamond: 'Diamond',
  cylinder: 'Cylinder',
  line: 'Line',
  arrow: 'Arrow',
};

export function boardSource(workspace: Workspace): Source {
  /** An item that changes is replaced, so what was found in it once stays true. */
  const known = new WeakMap<Item, Entry[]>();
  let title: Entry | null = null;

  function entriesIn(item: Item): Entry[] {
    const { id } = item;
    const entry = (rest: Pick<Entry, 'kind' | 'icon' | 'text'> & Partial<Entry>): Entry => ({
      key: id,
      at: () => workspace.items.get(id) ?? null,
      open: () => workspace.pick(id),
      ...rest,
    });
    switch (item.type) {
      case 'area':
        return [
          entry({
            kind: 'Area',
            icon: 'area',
            text: item.title || 'Untitled area',
            weight: 1.6,
            listed: true,
          }),
        ];
      case 'note': {
        if (item.view === 'text') {
          return item.text.trim() ? [entry({ kind: 'Note', icon: 'note', text: item.text })] : [];
        }
        const sheet = new Sheet(item.cells);
        const show = (ref: string) => (workspace.foundCell = { item: id, ref });
        return Object.keys(item.cells).map((ref) =>
          entry({
            key: `${id} ${ref}`,
            kind: `Cell ${ref}`,
            icon: 'sheet',
            text: sheet.text(ref),
            weight: 0.9,
            preview: () => show(ref),
            open: () => {
              workspace.pick(id);
              show(ref);
            },
          }),
        );
      }
      case 'shape':
        return item.text.trim()
          ? [entry({ kind: SHAPES[item.shape], icon: item.shape, text: item.text, weight: 1.1 })]
          : [];
      case 'gallery':
        return item.members.map((member) =>
          entry({
            key: member.id,
            ...FILES[member.type],
            text: member.name,
            weight: 1.2,
            open: () => workspace.pick(member.id),
          }),
        );
      case 'image':
      case 'audio':
      case 'video':
      case 'model':
      case 'file':
        return [entry({ ...FILES[item.type], text: item.name, weight: 1.2 })];
      case 'stroke':
      case 'screen':
        return [];
    }
  }

  return {
    *entries() {
      if (title?.text !== workspace.title) {
        title = {
          key: 'title',
          kind: 'The whole board',
          icon: 'home',
          text: workspace.title,
          weight: 1.6,
          at: () => null,
          open: () => workspace.fitAll(),
        };
      }
      if (title.text) yield title;
      yield* workspace.areas.flatMap(remembered);
      for (const item of workspace.items.values()) {
        if (item.type !== 'area') yield* remembered(item);
      }
    },
  };

  function remembered(item: Item): Entry[] {
    let entries = known.get(item);
    if (!entries) known.set(item, (entries = entriesIn(item)));
    return entries;
  }
}
