import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./frontend/src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: [
      'frontend/**/*.test.ts',
      'frontend/**/*.test.tsx',
      'backend/**/*.test.ts',
      'backend/**/*.test.tsx',
      'shared/**/*.test.ts',
      'shared/**/*.test.tsx',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
