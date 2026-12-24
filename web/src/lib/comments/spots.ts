import type { ModelScene } from '../models/viewer';
import type { ModelView } from '../models/view';
import type { ItemComments } from '../context';
import type { Thread } from './thread';

/** Looking for what is in front of a spot takes long for detailed models. */
const REST_MS = 90;

/**
 * Tells the comments of a model where they are on its picture, and once it is
 * at rest which of them are on the far side. Returns how to stop.
 */
export function watchSpots(
  comments: ItemComments,
  item: string,
  scene: ModelScene,
  view: ModelView,
  aspect: number,
  spots: readonly Thread[],
): () => void {
  const { bounds } = scene;
  const stop = comments.describe(item, {
    model: { bounds, aspect, pick: (at) => scene.pick(at, view, aspect) },
  });
  const timer = setTimeout(() => {
    for (const { id, anchor } of spots) {
      if (anchor.kind !== 'spot') continue;
      if (scene.hides(anchor, view, aspect)) comments.hidden.add(id);
      else comments.hidden.delete(id);
    }
  }, REST_MS);
  return () => {
    clearTimeout(timer);
    stop();
  };
}
