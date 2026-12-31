import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { generateSqliteTestClient } from './scripts/sqlite-test-client.ts';

export const sourceAlias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

function sqliteTestClient(): Plugin {
  const entry = resolve(sourceAlias['@'], 'generated/prisma/client');
  let client: ReturnType<typeof generateSqliteTestClient> | undefined;
  return {
    name: 'sqlite-test-client',
    enforce: 'pre',
    resolveId(id, importer) {
      if (!importer || !id.includes('generated/prisma/client')) return;
      // Vite expands @ first. The copied PostgreSQL factory uses the same relative
      // import as the application, but resolves it inside its own temporary tree.
      const path = resolve(dirname(importer), id);
      if (path !== entry && path !== entry + '.ts') return;
      client ??= generateSqliteTestClient();
      return client.then(({ clientPath }) => normalizePath(clientPath));
    },
    async closeBundle() {
      if (client) (await client)[Symbol.dispose]();
    },
  };
}

export default defineConfig({
  envDir: false,
  // Client generation is part of startup, not a source edit.
  server: { watch: { ignored: ['**/.sqlite-test-*/**'] } },
  resolve: { alias: sourceAlias },
  plugins: [sqliteTestClient()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./scripts/setup-regression.ts'],
  },
});
