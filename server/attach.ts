import type { Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { openDb } from './db.ts';
import { createHub, type Conn } from './hub.ts';
import { loadEconomy } from './sui.ts';

/** Serve the online hub over WebSocket at /net on an existing HTTP server. */
export function attachHub(http: Server, dbFile: string) {
  mkdirSync(dirname(dbFile), { recursive: true });
  const hub = createHub(openDb(dbFile), Date.now, loadEconomy(resolve(import.meta.dirname, '..')));
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  http.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/net')) return; // leave other upgrades (Vite's hot reload) alone
    wss.handleUpgrade(req, socket, head, (ws) => {
      const conn: Conn = { send: (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m)) };
      ws.on('message', (data) => void hub.message(conn, String(data))?.catch((e) => console.error('hub', e)));
      ws.on('close', () => hub.close(conn));
      ws.on('error', () => ws.close());
    });
  });
  return hub;
}
