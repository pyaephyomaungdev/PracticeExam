import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  test: {
    environment: 'node',
    // `.tsx` is included so React components can be render-tested with renderToStaticMarkup.
    include: ['src/**/*.test.{ts,tsx}', 'worker/**/*.test.{ts,tsx}']
  }
});
