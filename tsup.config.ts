import { defineConfig } from 'tsup';

export default defineConfig({
    entry: {
        'bin/index': 'bin/index.ts',
        'bin/scan-worker': 'src/scanner/fn-scanner-worker.ts',
        index: 'src/index.ts',
    },
    format: ['esm'],
    target: 'node22',
    clean: true,
    sourcemap: true,
});
