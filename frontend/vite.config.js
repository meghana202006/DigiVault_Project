// import { defineConfig } from 'vite'
// import react from '@vitejs/plugin-react'
// import tailwindcss from '@tailwindcss/vite'

// // Backend URL for proxy. If you see ECONNREFUSED, start the backend: cd backend && npm run dev
// const backendUrl = process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5000';

// // https://vite.dev/config/
// export default defineConfig({
//   plugins: [
//     react(),
//     tailwindcss(),
//     // Apryse WebViewer: serve .gz/.br with Content-Encoding so browser decompresses (removes "array is empty" / degradation warning)
//     {
//       name: 'content-encoding-webviewer',
//       configureServer(server) {
//         server.middlewares.use((req, res, next) => {
//           const url = req.url || '';
//           if (url.endsWith('.gz')) res.setHeader('Content-Encoding', 'gzip');
//           else if (url.endsWith('.br')) res.setHeader('Content-Encoding', 'br');
//           next();
//         });
//       },
//     },
//   ],
//   server: {
//     port: 5173,
//     host: '127.0.0.1',  // Bind to IPv4 only; avoids EACCES on Windows when binding to ::1 (IPv6)
//     strictPort: false,   // If port 3000 is in use, Vite will try the next available port
//     proxy: {
//       // Proxy /api to backend. ECONNREFUSED = backend not running (start: cd backend && npm run dev)
//       '/api': {
//         target: backendUrl,
//         changeOrigin: true,
//         secure: false,
//         ws: false, // Disabled: no backend WS server; avoids "[vite] ws proxy socket error: ECONNABORTED"
//         // Long enough for last chunk request to stay open until MEGA upload + DB save complete
//         timeout: 900000,      // 15 minutes
//         proxyTimeout: 900000,
//       },
//     },
//   },
// })

import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Local dev default: backend runs on localhost:5000
const backendUrl = process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5000';

/** Scan-before-cipher: explicit in config so dev works without guessing .env loading. */
function resolveViteEnableUploadScan(env) {
  const raw = env.VITE_ENABLE_UPLOAD_SCAN
  if (raw === 'false' || raw === '0') return 'false'
  if (raw === 'true' || raw === '1') return raw
  return 'true'
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, '')
  const viteEnableUploadScan = resolveViteEnableUploadScan(env)

  return {
  define: {
    'import.meta.env.VITE_ENABLE_UPLOAD_SCAN': JSON.stringify(viteEnableUploadScan),
  },
  envDir: __dirname,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'content-encoding-webviewer',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url || '';
          if (url.endsWith('.gz')) res.setHeader('Content-Encoding', 'gzip');
          else if (url.endsWith('.br')) res.setHeader('Content-Encoding', 'br');
          next();
        });
      },
    },
  ],
  server: {
    // Use "localhost" so the browser hostname is "localhost" — required for WebAuthn/passkeys
    // (127.0.0.1 is rejected: "invalid domain"). Override with VITE_DEV_HOST=127.0.0.1 if you must
    // bind IPv4 only; then open the app at http://localhost:5173 anyway for passkeys.
    host: process.env.VITE_DEV_HOST || 'localhost',
    port: 5173,
    // Fail fast if 5173 is taken (avoids silently using another port while you still open :5173)
    strictPort: true,
    proxy: {
      '/api': {
        target: backendUrl,
        changeOrigin: true,
        secure: false,
        ws: false,
        timeout: 900000,
        proxyTimeout: 900000,
      },
    },
  },
}
})