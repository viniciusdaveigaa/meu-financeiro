import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const API_ROUTES = {
  '/api/connect-token': () => import('./api/connect-token.js'),
  '/api/pluggy/accounts': () => import('./api/pluggy/accounts.js'),
  '/api/pluggy/connections': () => import('./api/pluggy/connections.js'),
  '/api/pluggy/sync': () => import('./api/pluggy/sync.js')
}

function attachLocalApiMiddleware(middlewares, mode) {
  // Carrega variáveis sem prefixo VITE_ (ex.: PLUGGY_CLIENT_ID / PLUGGY_CLIENT_SECRET) apenas no servidor Node
  const env = loadEnv(mode, process.cwd(), '')
  for (const key of [
    'PLUGGY_CLIENT_ID',
    'PLUGGY_CLIENT_SECRET',
    'PLUGGY_ALLOWED_EMAILS',
    'PLUGGY_CREDENTIALS_JSON',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_ANON_KEY'
  ]) {
    if (env[key] && !process.env[key]) {
      process.env[key] = env[key]
    }
  }

  middlewares.use(async (req, res, next) => {
    const pathname = (req.url || '/').split('?')[0]
    const loader = API_ROUTES[pathname]
    if (!loader) return next()

    try {
      const mod = await loader()
      await mod.default(req, res)
    } catch (err) {
      console.error(`[Local API Middleware] ${pathname}`, err)
      if (!res.writableEnded) {
        res.statusCode = 500
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: 'Erro interno na rota local da API.' }))
      }
    }
  })
}

function pluggyLocalApiPlugin(mode) {
  return {
    name: 'pluggy-local-api',
    configureServer(server) {
      attachLocalApiMiddleware(server.middlewares, mode)
    },
    configurePreviewServer(server) {
      attachLocalApiMiddleware(server.middlewares, mode)
    }
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), pluggyLocalApiPlugin(mode)]
}))
