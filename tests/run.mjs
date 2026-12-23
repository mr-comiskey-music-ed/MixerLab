// Runs every tests/*.test.ts file. Uses the Vite that already builds the app, so there is nothing extra to
// install. `npm run build` runs this first: if a test fails, the new version doesn't go live and the
// working one stays up. Run it alone with `npm test`.
import { readdirSync } from 'node:fs';
import { createServer } from 'vite';

// The bits of a browser the app's logic touches.
const store = new Map();
globalThis.window = Object.assign(globalThis.window ?? {}, {
  localStorage: {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
  },
  location: { origin: 'https://example.test', pathname: '/', search: '' },
});

const files = readdirSync(new URL('.', import.meta.url)).filter((f) => f.endsWith('.test.ts')).sort();
if (!files.length) throw new Error('No tests found in tests/');

const vite = await createServer({
  configFile: false,
  root: new URL('..', import.meta.url).pathname,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
for (const f of files) await vite.ssrLoadModule(`/tests/${f}`);
await vite.close();
