import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        spikePen: resolve(import.meta.dirname, 'spike/pen.html'),
      },
    },
  },
  test: { passWithNoTests: true },
})
