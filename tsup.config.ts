import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    'bin/index': 'bin/index.ts',
    index: 'src/index.ts',
  },
  format: ['esm'],
  target: 'node20',
  clean: true,
  sourcemap: true,
  banner: {
    js: '#!/usr/bin/env node',
  },
});
