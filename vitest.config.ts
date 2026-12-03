import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Unit tests for pure logic (e.g. app/utils/location). They run in Node, without Nuxt or a device.
export default defineConfig({
  resolve: {
    alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) } // Nuxt's alias for shared/, so utils can import it
  },
  test: {
    include: ['app/**/*.test.ts'],
    environment: 'node'
  }
})
