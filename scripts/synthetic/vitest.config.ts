import { sourceAlias } from '../../vitest.config.ts';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: sourceAlias },
  envDir: false,
  test: { include: ['scripts/synthetic/runner.ts'], testTimeout: 7200000, cache: false },
});
