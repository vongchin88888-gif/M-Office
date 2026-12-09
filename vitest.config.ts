import path from 'node:path';
import { defineConfig } from 'vitest/config';

const sharedAliases = {
  '@moffice/types': path.resolve(__dirname, 'packages/types/src/index.ts'),
  '@moffice/config': path.resolve(__dirname, 'packages/config/src/index.ts'),
  '@moffice/validation': path.resolve(__dirname, 'packages/validation/src/index.ts'),
  '@moffice/ui': path.resolve(__dirname, 'packages/ui/src/index.tsx'),
  '@moffice/database': path.resolve(__dirname, 'database/src/index.ts'),
};

export default defineConfig({
  resolve: {
    alias: sharedAliases,
  },
  test: {
    fileParallelism: false,
    projects: [
      {
        resolve: { alias: sharedAliases },
        test: {
          name: 'unit',
          include: [
            'packages/**/*.spec.ts',
            'apps/**/*.spec.ts',
            'services/**/*.spec.ts',
            'database/**/*.spec.ts',
          ],
          environment: 'node',
        },
      },
      {
        resolve: { alias: sharedAliases },
        test: {
          name: 'integration',
          setupFiles: ['tests/setup.ts'],
          include: ['tests/integration/**/*.spec.ts', 'tests/e2e/**/*.spec.ts'],
          exclude: ['tests/playwright/**', '**/node_modules/**', '**/dist/**'],
          environment: 'node',
          fileParallelism: false,
          testTimeout: 30000,
        },
      },
    ],
  },
});
