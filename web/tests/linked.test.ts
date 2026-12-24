import { describe, expect, it } from 'vitest';
import { skipReason } from '../src/lib/linked/files';
import {
  EMPTY_QUIET_MS,
  QUIET_MS,
  Watcher,
  type FoundFile,
  type Signature,
} from '../src/lib/linked/watcher';

/** A folder that a program writes to, with a clock that tests move. */
class Folder {
  now = 1_000_000;
  readonly files = new Map<string, { content: string; modified: number }>();
  /** Called whenever a file is opened. */
  opened: (name: string) => void = () => {};

  write(name: string, content: string) {
    this.files.set(name, { content, modified: this.now });
  }

  rename(from: string, to: string) {
    this.files.set(to, this.files.get(from)!);
    this.files.delete(from);
  }

  list(): FoundFile[] {
    return [...this.files.keys()].map((name) => ({
      name,
      open: async () => {
        this.opened(name);
        const file = this.files.get(name);
        if (!file) throw new DOMException('gone', 'NotFoundError');
        return new File([file.content], name, { lastModified: file.modified });
      },
    }));
  }
}

function follow(folder: Folder, seen?: Map<string, Signature>) {
  const read: string[] = [];
  const watcher = new Watcher(
    async (file) => void read.push(`${file.name}: ${await file.text()}`),
    seen,
    () => folder.now,
  );
  const after = (ms: number) => {
    folder.now += ms;
    return watcher.check(folder.list());
  };
  return { read, after, watcher };
}

describe('linked files', () => {
  it('are read once they have stopped changing', async () => {
    const folder = new Folder();
    const { read, after } = follow(folder);
    folder.write('mix.wav', 'a');
    expect((await after(0)).waiting).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      folder.write('mix.wav', 'a'.repeat(i + 2));
      await after(QUIET_MS - 100);
    }
    expect(read).toEqual([]);
    expect((await after(QUIET_MS)).waiting).toBe(false);
    expect(read).toEqual(['mix.wav: aaaaaa']);
    await after(QUIET_MS);
    await after(QUIET_MS);
    expect(read).toHaveLength(1);
  });

  it('are read when only the time changes, as the size may stay the same', async () => {
    const folder = new Folder();
    folder.write('a.png', 'one');
    const { read, after } = follow(folder);
    await after(0);
    await after(QUIET_MS);
    folder.write('a.png', 'two');
    await after(10);
    await after(QUIET_MS);
    expect(read).toEqual(['a.png: one', 'a.png: two']);
  });

  it('are not taken for empty while a program is about to fill them', async () => {
    const folder = new Folder();
    const { read, after } = follow(folder);
    folder.write('mix.wav', '');
    await after(0);
    expect((await after(QUIET_MS * 2)).waiting).toBe(true);
    folder.write('mix.wav', 'done');
    await after(0);
    await after(QUIET_MS);
    expect(read).toEqual(['mix.wav: done']);

    folder.write('mix.wav', '');
    await after(0);
    expect((await after(EMPTY_QUIET_MS)).waiting).toBe(false);
    expect(read).toHaveLength(1);
  });

  it('may be replaced by renaming another file', async () => {
    const folder = new Folder();
    folder.write('a.blend', 'one');
    const { read, after } = follow(folder);
    await after(0);
    await after(QUIET_MS);
    folder.now += 1000;
    folder.write('new', 'two');
    folder.files.delete('a.blend');
    await after(100);
    folder.rename('new', 'a.blend');
    await after(100);
    await after(QUIET_MS);
    expect(read).toEqual(['a.blend: one', 'a.blend: two']);
  });

  it('that change while they are read are read again', async () => {
    const folder = new Folder();
    folder.write('mix.wav', 'half');
    const { read, after } = follow(folder);
    await after(0);
    let opens = 0;
    folder.opened = () => {
      opens += 1;
      // Between reading the content and making sure that nothing changed.
      if (opens === 2) folder.files.set('mix.wav', { content: 'whole', modified: folder.now + 1 });
    };
    expect((await after(QUIET_MS)).unreadable).toEqual(['mix.wav']);
    expect(read).toEqual([]);
    await after(0);
    await after(QUIET_MS);
    expect(read).toEqual(['mix.wav: whole']);
  });

  it('that cannot be opened do not hold up the others', async () => {
    const folder = new Folder();
    folder.write('locked.psd', 'x');
    folder.write('a.png', 'y');
    folder.opened = (name) => {
      if (name === 'locked.psd') throw new DOMException('locked', 'NotReadableError');
    };
    const { read, after } = follow(folder);
    await after(0);
    expect((await after(QUIET_MS)).unreadable).toEqual(['locked.psd']);
    expect(read).toEqual(['a.png: y']);
    folder.opened = () => {};
    await after(0);
    await after(QUIET_MS);
    expect(read).toEqual(['a.png: y', 'locked.psd: x']);
  });

  it('that were read in an earlier visit are not read again', async () => {
    const folder = new Folder();
    folder.write('a.png', 'one');
    const seen = new Map<string, Signature>();
    const first = follow(folder, seen);
    await first.after(0);
    await first.after(QUIET_MS);
    const second = follow(folder, structuredClone(seen));
    await second.after(0);
    await second.after(QUIET_MS);
    expect(second.read).toEqual([]);
  });

  it('are left alone once the link has ended', async () => {
    const folder = new Folder();
    folder.write('a.png', 'one');
    const { read, after, watcher } = follow(folder);
    await after(0);
    folder.now += QUIET_MS;
    await watcher.check(folder.list(), AbortSignal.abort());
    expect(read).toEqual([]);
  });

  it.each([
    ['.DS_Store', 'hidden'],
    ['Thumbs.db', 'hidden'],
    ['~$report.docx', 'temporary'],
    ['scene.blend1', 'temporary'],
    ['scene.blend@', 'temporary'],
    ['mix.wav.tmp', 'temporary'],
    ['mix.wav.reapeaks', 'temporary'],
    ['video.mp4.crdownload', 'temporary'],
    ['scene.blend', null],
    ['mix.wav', null],
    ['template.png', null],
    ['README', null],
  ])('named %s are %s', (name, reason) => {
    expect(skipReason(name)).toBe(reason);
  });
});
