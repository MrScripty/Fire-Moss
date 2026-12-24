import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { APP_ORIGIN, APP_PORT, RELAY_PORT } from './e2e/ports';

/**
 * Runs the production build from a sub-path, as GitHub Pages does, with real
 * browsers connected through a real iroh relay on this machine.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 3,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `${APP_ORIGIN}/Fire-Moss/`,
    trace: 'retain-on-failure',
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-audio-capture=${resolve('e2e/fixtures/voice.wav')}`,
      ],
    },
  },
  webServer: [
    {
      command: `cargo run -p fire-moss-xtask --features relay -- relay ${RELAY_PORT}`,
      cwd: '..',
      url: `http://localhost:${RELAY_PORT}/ping`,
      timeout: 600_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx vite preview --base /Fire-Moss/ --port ${APP_PORT} --strictPort`,
      url: `${APP_ORIGIN}/Fire-Moss/`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
