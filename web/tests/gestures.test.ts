import { beforeEach, describe, expect, it } from 'vitest';
import { Board } from '../src/lib/board/board';
import { asOneStep, type PointerInfo } from '../src/lib/canvas/gestures';

let board: Board;
let id: string;
const x = () => board.get(id)?.x;
const to = (x: number) => board.update([[id, { x }]]);
const steps = () => board.undo.undoStack.length;
const at = (px: number): PointerInfo => ({ px, py: 0, shift: false, alt: false, pressure: 0.5 });

/** Yjs starts a new step after half a second. */
function pause(): void {
  if (board.undo.lastChange > 0) board.undo.lastChange -= 60_000;
}

const drag = () =>
  asOneStep(board.undo, () => ({
    move: ({ px }) => to(px),
    end: () => board.restack([id], 'front'),
    cancel() {},
  }))!;

beforeEach(() => {
  board = new Board();
  id = board.add({ type: 'note', tone: 'sun', text: '', x: 0, y: 0, w: 100, h: 100 });
  board.checkpoint();
});

describe('a gesture is one undo step', () => {
  it.each(['end', 'cancel'] as const)('however long it takes, until its %s', (how) => {
    const gesture = drag();
    for (const px of [10, 20, 30]) {
      gesture.move(at(px));
      pause();
      // As what a gesture calls may do.
      board.checkpoint();
    }
    gesture[how]();
    expect(steps()).toBe(2);
    board.undo.undo();
    expect(x()).toBe(0);
    board.undo.redo();
    expect(x()).toBe(30);
  });

  it('apart from what comes right before and after it', () => {
    to(1);
    const first = drag();
    first.move(at(2));
    first.end();
    const second = drag();
    second.move(at(3));
    second.cancel();
    to(4);
    for (const before of [3, 2, 1, 0]) {
      board.undo.undo();
      expect(x()).toBe(before);
    }
  });

  it('after which time counts again', () => {
    drag().end();
    to(1);
    to(2);
    pause();
    to(3);
    board.undo.undo();
    expect(x()).toBe(2);
    board.undo.undo();
    expect(x()).toBe(0);
  });

  it('also when the one before it never ended', () => {
    const lost = drag();
    lost.move(at(1));
    const next = drag();
    next.move(at(2));
    lost.end();
    pause();
    next.move(at(3));
    next.end();
    board.undo.undo();
    expect(x()).toBe(1);
    board.undo.undo();
    expect(x()).toBe(0);
  });

  it('also when it fails', () => {
    const start = () => {
      throw new Error('broken');
    };
    expect(() => asOneStep(board.undo, start)).toThrow('broken');
    const gesture = asOneStep(board.undo, () => ({ move() {}, end: start, cancel() {} }))!;
    expect(gesture.end).toThrow('broken');
    expect(asOneStep(board.undo, () => null)).toBeNull();
    to(1);
    pause();
    to(2);
    board.undo.undo();
    expect(x()).toBe(1);
  });

  it('of which undo in the middle takes back what was done so far', () => {
    const gesture = drag();
    gesture.move(at(10));
    board.undo.undo();
    expect(x()).toBe(0);
    gesture.move(at(20));
    pause();
    gesture.move(at(30));
    gesture.end();
    board.undo.undo();
    expect(x()).toBe(0);
    expect(board.get(id)).not.toBeNull();
  });
});

describe('a key that is held', () => {
  it('goes on with the step it started', () => {
    to(8);
    pause();
    board.undo.resume();
    to(16);
    board.undo.undo();
    expect(x()).toBe(0);
  });

  it('does not go on with one that was closed', () => {
    to(8);
    board.checkpoint();
    board.undo.resume();
    to(16);
    board.undo.undo();
    expect(x()).toBe(8);
  });
});
