// The online hub on Cloudflare: one Durable Object holds every connection and its own SQLite database.
// Deploy with worker/wrangler.jsonc (see README).
import { DurableObject } from 'cloudflare:workers';
import deployment from '../deployments/testnet.json';
import { createHub, type Conn, type Hub } from '../server/hub.ts';
import { createDb, type Sql } from '../server/store.ts';
import { buildEconomy } from '../server/sui.ts';

type Env = { HUB: DurableObjectNamespace<HubObject>; SIGNER_KEY?: string; SPONSOR_KEY?: string };

const MAX_MESSAGE = 16 * 1024;

function durableSql(sql: SqlStorage): Sql {
  return {
    exec: (q) => void sql.exec(q),
    prepare: (q) => ({
      get: (...p) => sql.exec(q, ...p).toArray()[0],
      all: (...p) => sql.exec(q, ...p).toArray(),
      run: (...p) => void sql.exec(q, ...p).toArray(),
    }),
    close: () => {},
  };
}

export class HubObject extends DurableObject<Env> {
  private hub: Hub;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const eco = env.SIGNER_KEY ? buildEconomy(deployment, env.SIGNER_KEY, env.SPONSOR_KEY) : undefined;
    this.hub = createHub(createDb(durableSql(ctx.storage.sql)), Date.now, eco);
  }

  override async fetch(): Promise<Response> {
    const [client, ws] = Object.values(new WebSocketPair());
    // plain accept, not hibernation: parties and presence live in memory
    ws.accept();
    const conn: Conn = { send: (m) => void (ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))) };
    ws.addEventListener('message', (e) => {
      if (typeof e.data !== 'string' || e.data.length > MAX_MESSAGE) return ws.close(1009, 'message too big');
      void this.hub.message(conn, e.data)?.catch((err) => console.error('hub', err));
    });
    ws.addEventListener('close', () => {
      this.hub.close(conn);
      ws.close();
    });
    ws.addEventListener('error', () => this.hub.close(conn));
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(req, env) {
    if (new URL(req.url).pathname !== '/net') return new Response('Lophidonia hub');
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    return env.HUB.get(env.HUB.idFromName('main')).fetch(req);
  },
} satisfies ExportedHandler<Env>;
