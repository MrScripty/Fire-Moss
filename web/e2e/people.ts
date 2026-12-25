import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { QUERY } from './ports';

/** One person with their own browser profile. */
export class Person {
  constructor(
    readonly name: string,
    readonly page: Page,
    readonly context: BrowserContext,
    readonly problems: string[],
  ) {}

  get board() {
    return this.page.getByRole('main', { name: 'Board' });
  }

  async startBoard(): Promise<void> {
    await this.page.goto(QUERY);
    await this.page.getByLabel('Your name').fill(this.name);
    await this.page.getByRole('button', { name: 'Start a new board' }).click();
    await expect(this.page.getByText('Only you are here')).toBeVisible();
  }

  /** Without a kind, whatever the dialog offers first. */
  async inviteLink(kind?: 'Can edit' | 'Can only look'): Promise<string> {
    await this.page.getByRole('button', { name: 'Invite' }).click();
    if (kind) await this.page.getByLabel(kind).check({ force: true });
    const copy = this.page.getByRole('dialog').getByRole('button', { name: 'Copy link' });
    await expect(copy).toBeEnabled();
    const link = await this.page.getByLabel('Invite link').inputValue();
    await this.page.getByRole('button', { name: 'Close' }).click();
    return link;
  }

  async join(link: string): Promise<void> {
    await this.page.goto(link);
    await this.page.getByLabel('Your name').fill(this.name);
    await this.page.getByRole('button', { name: 'Join the board' }).click();
    await expect(this.board).toBeVisible();
  }

  async sees(other: Person): Promise<void> {
    await expect(this.follow(other)).toBeVisible();
  }

  follow(other: Person) {
    return this.page.getByRole('button', { name: `Follow ${other.name}` });
  }

  async addFiles(
    files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0],
  ): Promise<void> {
    await this.page.getByLabel('Files to add').setInputFiles(files);
  }

  async drag(from: [number, number], to: [number, number], steps = 12): Promise<void> {
    await this.page.mouse.move(...from);
    await this.page.mouse.down();
    await this.page.mouse.move(...to, { steps });
    await this.page.mouse.up();
  }
}

interface Options {
  /** Blocks direct connections. */
  relayOnly?: boolean;
  /** Uses Firefox instead of Chromium. */
  firefox?: boolean;
  /** Dresses up on holidays. Off, or what tests see would depend on the day they run. */
  holidays?: boolean;
}

interface Fixtures {
  /** Opens a separate browser profile. */
  person: (name: string, options?: Options) => Promise<Person>;
}

async function open(
  browser: Browser,
  name: string,
  { relayOnly = false, firefox = false, holidays = false }: Options,
): Promise<Person> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Firefox grants this through a preference instead.
  if (!firefox) await context.grantPermissions(['microphone']);
  if (!holidays) {
    await context.addInitScript(() => {
      // An empty page, where tests send people who go away, has no storage.
      if (location.origin === 'null') return;
      const key = 'fire-moss:effects';
      if (!localStorage.getItem(key)) localStorage.setItem(key, '{"holidays":false}');
    });
  }
  if (relayOnly) {
    // Without a TURN server this leaves WebRTC no way to connect, which is
    // what a strict firewall does.
    await context.addInitScript(() => {
      const Native = RTCPeerConnection;
      window.RTCPeerConnection = class extends Native {
        constructor(configuration?: RTCConfiguration) {
          super({ ...configuration, iceTransportPolicy: 'relay' });
        }
      };
    });
  }
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('console', (message) => {
    // Firefox reports the failure that `relayOnly` provokes.
    if (relayOnly && message.text().includes('ICE failed')) return;
    if (message.type() === 'error') problems.push(`${name}: ${message.text()}`);
  });
  return new Person(name, page, context, problems);
}

export const test = base.extend<Fixtures>({
  person: async ({ browser, playwright }, use) => {
    const people: Person[] = [];
    let firefox: Browser | undefined;
    await use(async (name, options = {}) => {
      if (options.firefox) {
        firefox ??= await playwright.firefox.launch({
          firefoxUserPrefs: {
            'media.navigator.streams.fake': true,
            'media.navigator.permission.disabled': true,
            'media.autoplay.default': 0,
          },
        });
      }
      const person = await open(firefox && options.firefox ? firefox : browser, name, options);
      people.push(person);
      return person;
    });
    const problems = people.flatMap((person) => person.problems);
    await Promise.all(people.map(({ context }) => context.close()));
    await firefox?.close();
    expect(problems, 'errors reported by the pages').toEqual([]);
  },
});

export async function together(
  person: Fixtures['person'],
  anaOptions?: Options,
  benOptions = anaOptions,
): Promise<[Person, Person]> {
  const [ana, ben] = [await person('Ana', anaOptions), await person('Ben', benOptions)];
  await ana.startBoard();
  await ben.join(await ana.inviteLink());
  await ana.sees(ben);
  await ben.sees(ana);
  return [ana, ben];
}

export { expect };
