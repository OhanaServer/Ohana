import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Guarda la página para usarla sin internet. Solo funciona en la versión compilada.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      manifest: false,
      workbox: {
        // Solo archivos de la página. /api no se guarda ni se responde desde la caché.
        globPatterns: ['**/*.{html,js,css,webp,woff2}'],
        globIgnores: ['**/VistaPdf-*', '**/crearPdf-*'], // el visor y el creador de PDF se descargan solo al usarlos
        navigateFallbackDenylist: [/^\/api(\/|$)/],
        // La versión nueva reemplaza a la vieja sin esperar a que se cierren las pestañas.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  // Partes opcionales de jsPDF que Ohana no usa: no entran en la compilación.
  build: { rolldownOptions: { external: ['html2canvas', 'canvg', 'dompurify'] } },
  // En desarrollo, las llamadas a /api van al backend local.
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
})
