import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // En desarrollo, las llamadas a /api van al backend local.
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
})
