import type { Attachment } from 'svelte/attachments';

/**
 * Lets the wheel scroll an element instead of moving the board, for as long as
 * there is something to scroll in that direction.
 */
export function ownScroll(enabled: boolean): Attachment<HTMLElement> {
  return (element) => {
    if (!enabled) return;
    const onwheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const { scrollTop, scrollLeft, clientHeight, clientWidth, scrollHeight, scrollWidth } =
        element;
      const room = (delta: number, at: number, visible: number, total: number) =>
        delta < 0 ? at > 0 : delta > 0 && at + visible < total - 1;
      const down = room(event.deltaY, scrollTop, clientHeight, scrollHeight);
      const across = room(event.deltaX, scrollLeft, clientWidth, scrollWidth);
      if (down || across) event.stopPropagation();
    };
    element.addEventListener('wheel', onwheel, { passive: true });
    return () => element.removeEventListener('wheel', onwheel);
  };
}
