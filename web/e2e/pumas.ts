import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { png } from './files';
import { build } from './keeper';
import { expect, type Person } from './people';
import { APP_ORIGIN } from './ports';

type Helper = (folder: string) => Promise<[command: string, ...options: string[]]>;

const python: Helper = async () => ['python3', 'public/pumas-bridge.py'];
const keeper: Helper = async (folder) => [
  await build('--bin', 'fire-moss-keeper'),
  ...['run', '--headless', '--data-folder', folder],
];

/** What stands between the page and Pumas. Both do the same. */
export const HELPERS = [
  { name: 'the Python helper', helper: python },
  { name: 'Fire Moss Keeper', helper: keeper },
];

interface Options {
  /** Whether this version of Pumas can speak. */
  speaks: boolean;
  /** The Python one unless another is given. */
  helper?: Helper;
}

/** Work that Pumas was given. */
export interface Asked {
  path: string;
  body: { model: string; messages?: { content: string }[]; input?: unknown };
  /** Whether the other side hung up before it was done. */
  stopped: boolean;
}

export interface FakePumas {
  /** Where the helper answers. */
  address: string;
  asked: Asked[];
  close(): Promise<void>;
}

/**
 * A stand-in for Pumas Library that, like the real one, turns websites away.
 * The helper between it and the page is the real one.
 */
function pretendToBePumas(speaks: boolean, asked: Asked[]): Server {
  const words = '# Moss\n\nIt **grows** slowly.'.split(/(?<= )/);
  const server = createServer((request, response) => {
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
      if (request.method === 'POST') {
        const one: Asked = { path: request.url!, body, stopped: false };
        asked.push(one);
        response.on('close', () => (one.stopped = !response.writableFinished));
      }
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
      } else if (request.url === '/v1/audio/speech' && speaks) {
        response.writeHead(200, { 'Content-Type': 'audio/wav' });
        response.end(readFileSync('e2e/fixtures/voice.wav'));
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
  return server;
}

/** Starts both, on ports that are free. */
export async function startPumas({ speaks, helper = python }: Options): Promise<FakePumas> {
  const asked: Asked[] = [];
  const server = pretendToBePumas(speaks, asked);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const folder = await mkdtemp(join(tmpdir(), 'fire-moss-pumas-'));
  const [command, ...options] = await helper(folder);
  const running = spawn(command, [
    ...options,
    ...['--port', '0'],
    ...['--pumas', `http://127.0.0.1:${port}`],
    ...['--allow-origin', APP_ORIGIN],
  ]);
  const address = await new Promise<string>((resolve, reject) => {
    running.stdout.on('data', (text) => {
      const found = /Ready at (\S+)/.exec(String(text));
      if (found) resolve(found[1]!);
    });
    running.on('exit', () => reject(new Error('The helper did not start')));
  });
  const close = async () => {
    const gone = new Promise((resolve) => running.once('exit', resolve));
    running.kill();
    await gone;
    server.close();
    await rm(folder, { recursive: true, force: true });
  };
  return { address, asked, close };
}

export const panelOf = ({ page }: Person) =>
  page.getByRole('complementary', { name: 'Generate with Pumas' });

/** Opens the panel and connects it to one's own Pumas. */
export async function connect(who: Person, address: string): Promise<void> {
  await who.page.getByRole('button', { name: 'Generate with Pumas' }).click();
  const panel = panelOf(who);
  await panel.getByText('Address', { exact: true }).click();
  await panel.getByLabel('Address of the helper').fill(address);
  await panel.getByRole('button', { name: 'Connect to Pumas' }).click();
  await expect(panel.getByLabel('Model')).toHaveValue('writer');
}
