import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs let the same build run at any path, including
  // https://<user>.github.io/<repository>/.
  base: './',
  plugins: [svelte()],
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
  build: { target: 'es2023', chunkSizeWarningLimit: 900 },
  test: { include: ['tests/**/*.test.ts'] },
});
