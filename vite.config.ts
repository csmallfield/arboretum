import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
  resolve: {
    alias: {
      // Allows imports like: import { Toolbar } from '@/components/Toolbar/Toolbar'
      // This alias must survive the port to the SCF React branch unchanged.
      '@': path.resolve(__dirname, './src'),
    },
  },
})
