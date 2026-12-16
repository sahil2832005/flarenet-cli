import { defineConfig } from 'vitest/config';

// Only our own tests. Other folders can contain downloaded code.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'] } });
