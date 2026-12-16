import { defineConfig } from 'vitest/config';

// Relative base so the built site works from any sub-path (e.g. GitHub Pages /plclab/).
export default defineConfig({
  base: './',
  build: {
    // three.js alone is ~550 kB minified; that's expected for this app.
    chunkSizeWarningLimit: 1000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
