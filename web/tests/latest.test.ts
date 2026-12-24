import { describe, expect, it } from 'vitest';
import { Latest } from '../src/lib/latest';

/** Something that takes until `done` or `fail` to open. */
function slow(log: string[], name: string) {
  const { promise, resolve, reject } = Promise.withResolvers<{ name: string; close(): void }>();
  return {
    start: () => {
      log.push(`start ${name}`);
      return promise;
    },
    done: () => resolve({ name, close: () => log.push(`close ${name}`) }),
    fail: () => reject(new Error(name)),
  };
}

function setup() {
  const log: string[] = [];
  const [a, b, c] = [slow(log, 'a'), slow(log, 'b'), slow(log, 'c')];
  return { log, a, b, c, latest: new Latest() };
}

describe('of several things that are opened', () => {
  it('the last one wins, and nothing else stays open', async () => {
    const { log, a, b, c, latest } = setup();
    const first = latest.open(a.start);
    await Promise.resolve();
    const [second, third] = [latest.open(b.start), latest.open(c.start)];
    c.done();
    a.done();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(await third).toMatchObject({ name: 'c' });
    // One after the other, and what nobody waits for is not even started.
    expect(log).toEqual(['start a', 'close a', 'start c']);
  });

  it('one that fails does not stand in the way of the next', async () => {
    const { log, a, b, latest } = setup();
    const first = latest.open(a.start);
    await Promise.resolve();
    const second = latest.open(b.start);
    a.fail();
    b.done();
    expect(await first).toBeNull();
    expect(await second).toMatchObject({ name: 'b' });
    expect(log).toEqual(['start a', 'start b']);
  });

  it('only the last one says that it failed, after which others can be opened', async () => {
    const { a, b, latest } = setup();
    a.fail();
    await expect(latest.open(a.start)).rejects.toThrow('a');
    b.done();
    expect(await latest.open(b.start)).toMatchObject({ name: 'b' });
  });

  it('none is kept when nothing is wanted any more', async () => {
    const { log, a, latest } = setup();
    const first = latest.open(a.start);
    await Promise.resolve();
    latest.forget();
    a.done();
    expect(await first).toBeNull();
    expect(log).toEqual(['start a', 'close a']);
  });
});
