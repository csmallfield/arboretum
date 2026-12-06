import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  // ARBORETUM_BASE: the public path when the editor is served from a sub-path
  // (the documentation site hosts it at /arboretum/app/); '/' otherwise
  base: process.env.ARBORETUM_BASE ?? '/',
  // three chunks of a similar size, each under the 500 kB warning: React, the bdf4 library, the editor
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'bdf4', test: /src[\\/]bdf4[\\/]/ },
          ],
        },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
  resolve: {
    alias: {
      // Allows imports like: import { Toolbar } from '@/components/Toolbar/Toolbar'
      // This alias must survive the port to the SCF React branch unchanged.
      '@': path.resolve(__dirname, './src'),
    },
  },
})
