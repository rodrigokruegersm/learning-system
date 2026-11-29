import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: { port: 4318, strictPort: true, proxy: { '/api': 'http://127.0.0.1:4319', '/media': 'http://127.0.0.1:4319' } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
})
