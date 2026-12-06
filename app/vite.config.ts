import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// In development, /rpc forwards to a Solana RPC from the dev server (the public RPC refuses browsers).
// In production the same path is served by api/rpc.ts.
const RPC = process.env.RPC_URL ?? 'https://api.mainnet-beta.solana.com'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { 'process.env': {} },
  server: {
    proxy: {
      '/rpc': {
        target: RPC,
        changeOrigin: true,
        rewrite: () => new URL(RPC).pathname + new URL(RPC).search,
        configure: (proxy) => {
          proxy.on('proxyReq', (req) => {
            req.removeHeader('origin')
            req.removeHeader('referer')
          })
        },
      },
    },
  },
})
