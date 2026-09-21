import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/*
  HYBRID is iPad-first and cast to a large display; landscape is the target.

  `host: true` matters — the app is opened on the iPad over the LAN, not just on
  localhost.

  The port is taken from the environment when one is supplied, so a launcher can
  assign a free port. Nothing depends on the frontend's port: the QR codes the
  client scans point at the BACKEND's PUBLIC_URL, and the backend allows any
  origin. 5173 is only a convenient default.
*/
/* Surfaced in the home top bar. Read from package.json so the number on
   screen cannot disagree with what was actually built. */
const version = JSON.stringify(process.env.npm_package_version ?? '0.1.0')

export default defineConfig({
  define: { __APP_VERSION__: version },
  plugins: [react()],
  server: {
    host: true,
    port: Number(process.env.PORT) || 5173,
  },
})
