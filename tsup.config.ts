import { defineConfig } from 'tsup';

export default defineConfig({
    entry: {
        'bin/index': 'bin/index.ts',
        index: 'src/index.ts',
    },
    format: ['esm'],
    target: 'node22',
    clean: true,
    sourcemap: true,
});
