import type { Server } from 'node:http';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // one three.js: the add-ons (loaders, environments) import 'three', the game imports 'three/webgpu'
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  plugins: [
    {
      // the online hub runs inside the dev server at /net, so `npm run dev` is all you need
      name: 'lophidonia-online',
      async configureServer(server) {
        if (!server.httpServer) return;
        const { attachHub } = await import('./server/attach.ts');
        attachHub(server.httpServer as Server, process.env.LOPHIDONIA_DB ?? 'server/data/lophidonia.db');
      },
    },
  ],
  test: {
    globals: true,
    environment: 'node',
  },
});
