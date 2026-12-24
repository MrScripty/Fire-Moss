import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { png } from './files';
import { BUILD_MS, build } from './keeper';
import { expect, test, together } from './people';
import { APP_ORIGIN } from './ports';

/**
 * A stand-in for Pumas Library that, like the real one, turns websites away.
 * The helper between it and the page is the real one.
 */
function pretendToBePumas(): Server {
  const words = '# Moss\n\nIt **grows** slowly.'.split(/(?<= )/);
  return createServer((request, response) => {
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.headers.origin) return json(403, { error: { message: 'origin not permitted' } });
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      if (request.url === '/.well-known/pumas') {
        json(200, { endpoint: at, service_generation: 's', instance: { generation: 'i' } });
      } else if (request.url === '/v1/models') {
        json(200, {
          data: [
            { id: 'writer', capabilities: ['chat'] },
            { id: 'painter', capabilities: ['images'] },
            { id: 'speaker', capabilities: ['speech'] },
          ],
        });
      } else if (request.url === '/v1/model-operations') {
        const { width, height } = body.options;
        const picture = png(width / 8, height / 8).toString('base64');
        json(200, { result: { kind: 'image', png_base64: picture, seed: 1 } });
      } else if (request.url === '/v1/audio/speech') {
        json(404, { error: { code: 'route_not_found', message: 'No such route' } });
      } else {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const endless = JSON.stringify(body.messages).includes('forever');
        let next = 0;
        const timer = setInterval(() => {
          const content = words[endless ? next % words.length : next];
          next += 1;
          if (content === undefined) {
            clearInterval(timer);
            response.end('data: [DONE]\n\n');
          } else
            response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
        }, 60);
        response.on('close', () => clearInterval(timer));
      }
    });
  });
}

let server: Server;
let address = '';

/** What stands between the page and Pumas. Both do the same. */
const HELPERS = [
  {
    name: 'the Python helper',
    start: async () => ({ command: 'python3', options: ['public/pumas-bridge.py'] }),
  },
  {
    name: 'Fire Moss Keeper',
    start: async (folder: string) => ({
      command: await build('--bin', 'fire-moss-keeper'),
      options: ['run', '--headless', '--data-folder', folder],
    }),
  },
];

test.beforeAll(async () => {
  server = pretendToBePumas();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

test.afterAll(() => {
  server.close();
});

for (const { name, start } of HELPERS) {
  test.describe(`with ${name}`, () => {
    let helper: ChildProcess;
    let folder = '';

    test.beforeAll(async () => {
      test.setTimeout(BUILD_MS);
      folder = await mkdtemp(join(tmpdir(), 'fire-moss-pumas-'));
      const { port } = server.address() as AddressInfo;
      const { command, options } = await start(folder);
      helper = spawn(command, [
        ...options,
        ...['--port', '0'],
        ...['--pumas', `http://127.0.0.1:${port}`],
        ...['--allow-origin', APP_ORIGIN],
      ]);
      address = await new Promise((resolve, reject) => {
        helper.stdout!.on('data', (text) => {
          const found = /Ready at (\S+)/.exec(String(text));
          if (found) resolve(found[1]!);
        });
        helper.on('exit', () => reject(new Error('The helper did not start')));
      });
    });

    test.afterAll(async () => {
      const gone = new Promise((resolve) => helper.once('exit', resolve));
      helper.kill();
      await gone;
      await rm(folder, { recursive: true, force: true });
    });

    test('what Pumas makes appears on the board for everyone', async ({ person }) => {
      const [ana, ben] = await together(person);
      await ana.page.getByRole('button', { name: 'Generate with Pumas' }).click();
      const panel = ana.page.getByRole('complementary', { name: 'Generate with Pumas' });
      await expect(panel.getByText(`--allow-origin ${APP_ORIGIN}`)).toBeVisible();
      await panel.getByText('Address', { exact: true }).click();
      await panel.getByLabel('Address of the helper').fill(address);
      await panel.getByRole('button', { name: 'Connect to Pumas' }).click();

      await expect(panel.getByLabel('Model')).toHaveValue('writer');
      await panel.getByLabel('What to make').fill('About moss');
      await panel.getByRole('button', { name: 'Write' }).click();
      for (const { page } of [ana, ben]) {
        await expect(page.getByRole('heading', { name: 'Moss' })).toBeVisible();
        await expect(page.locator('strong')).toHaveText('grows');
        await expect(page.getByText('slowly.')).toBeVisible();
      }

      await panel.getByText('Picture', { exact: true }).click();
      await expect(panel.getByLabel('Model')).toHaveValue('painter');
      await panel.getByLabel('What to make').fill('A mossy log');
      await panel.getByRole('button', { name: 'Make picture' }).click();
      await expect(ben.page.getByRole('img', { name: 'A mossy log.png' })).toBeVisible();

      await panel.getByText('Speech', { exact: true }).click();
      await panel.getByLabel('What to say').fill('Hello');
      await panel.getByRole('button', { name: 'Speak' }).click();
      await expect(panel.getByRole('alert')).toContainText('This version of Pumas Library cannot');
      ana.problems.length = 0; // The browser logs the refusal as well.

      await panel.getByText('Text', { exact: true }).click();
      await panel.getByLabel('What to make').fill('forever');
      await panel.getByRole('button', { name: 'Write' }).click();
      await expect(ben.page.getByRole('group', { name: /Note/ })).toHaveCount(2);
      await panel.getByRole('button', { name: 'Stop' }).click();
      await expect(panel.getByRole('button', { name: 'Write' })).toBeVisible();
      await expect(panel.getByRole('alert')).toHaveCount(0);
    });
  });
}

test('a missing helper is explained', async ({ person }) => {
  const ana = await person('Ana');
  await ana.startBoard();
  await ana.page.getByRole('button', { name: 'Generate with Pumas' }).click();
  await ana.page.getByText('Address', { exact: true }).click();
  await ana.page.getByLabel('Address of the helper').fill('http://127.0.0.1:9');
  await ana.page.getByRole('button', { name: 'Connect to Pumas' }).click();
  await expect(ana.page.getByRole('alert')).toContainText('Nothing answered');
  ana.problems.length = 0;
});
