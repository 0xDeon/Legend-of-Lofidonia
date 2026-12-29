// Live check of the hosted hub: accounts, friends, a party session, wallet link and a sponsored testnet transaction.
// node scripts/check-hub.ts [wss://host/net]
import { randomBytes } from 'node:crypto';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { WebSocket } from 'ws';
import deployment from '../deployments/testnet.json' with { type: 'json' };

const url = process.argv[2] ?? 'wss://lophidonia-hub.lophidonia.workers.dev/net';

async function player() {
  const ws = new WebSocket(url);
  const inbox: any[] = [];
  const waiting = new Set<() => void>();
  ws.on('message', (d) => {
    inbox.push(JSON.parse(String(d)));
    for (const w of [...waiting]) w();
  });
  await new Promise((ok, no) => ws.once('open', ok).once('error', no));
  const next = (t: string, ok: (m: any) => boolean = () => true) =>
    new Promise<any>((done, fail) => {
      const timer = setTimeout(() => (waiting.delete(look), fail(new Error(`no ${t}; got ${JSON.stringify(inbox.slice(-3))}`))), 15000);
      const look = () => {
        const i = inbox.findIndex((m) => m.t === t && ok(m));
        if (i < 0) return;
        clearTimeout(timer);
        waiting.delete(look);
        done(inbox.splice(0, i + 1).at(-1));
      };
      waiting.add(look);
      look();
    });
  return { ws, next, send: (m: object) => ws.send(JSON.stringify(m)), name: `t_${randomBytes(5).toString('hex')}` };
}
const step = (s: string) => console.log(`ok  ${s}`);

const [a, b] = await Promise.all([player(), player()]);
const pass = randomBytes(9).toString('hex');
a.send({ t: 'register', user: a.name, pass });
b.send({ t: 'register', user: b.name, pass });
const { token } = await a.next('auth.ok');
await b.next('auth.ok');
step('two accounts');

a.send({ t: 'friend.add', user: b.name });
await b.next('social', (m) => m.requests.length === 1);
b.send({ t: 'friend.accept', user: a.name });
await a.next('social', (m) => m.friends.some((f: any) => f.online));
a.send({ t: 'party.invite', user: b.name });
await b.next('social', (m) => m.invites.length === 1);
b.send({ t: 'party.accept', from: a.name });
await a.next('party', (m) => m.members.length === 2);
step('friends and party');

a.send({ t: 'party.start', mode: 'expedition' });
const [s1, s2] = await Promise.all([a.next('session.start'), b.next('session.start')]);
if (s1.seed !== s2.seed) throw new Error('seeds differ');
const t0 = Date.now();
a.send({ t: 'relay', data: { k: 'echo' } });
await b.next('relay', (m) => m.from === a.name);
step(`shared session, relay in ${Date.now() - t0} ms`);
a.send({ t: 'score', why: 'game', kind: 'rabbit' });

const wallet = new Ed25519Keypair();
const address = wallet.toSuiAddress();
const message = `Link ${address} to ${a.name}`;
const { signature } = await wallet.signPersonalMessage(new TextEncoder().encode(message));
a.send({ t: 'wallet.link', address, message, signature });
await a.next('wallet');
step('wallet linked');

const tx = new Transaction();
const [coin] = tx.moveCall({ target: `${deployment.mock_lofi.packageId}::lofi::drip`, arguments: [tx.object(deployment.mock_lofi.objects.Faucet)] });
tx.transferObjects([coin], address);
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });
a.send({ t: 'sponsor', kind: toBase64(await tx.build({ client, onlyTransactionKind: true })) });
const sponsored = await a.next('sponsored');
const mine = await wallet.signTransaction(fromBase64(sponsored.bytes));
const res = await client.core.executeTransaction({ transaction: fromBase64(sponsored.bytes), signatures: [mine.signature, sponsored.signature] });
if (res.$kind !== 'Transaction') throw new Error(`transaction failed: ${JSON.stringify(res)}`);
step(`gasless transaction ${res.Transaction.digest}`);

a.send({ t: 'session.end' });
await b.next('session.end');
a.send({ t: 'room.create' });
const { code } = await a.next('party', (m) => m.code);
a.send({ t: 'party.start', mode: 'pvp' });
await a.next('session.start', (m) => m.mode === 'pvp');
const guest = await player();
guest.send({ t: 'guest', user: guest.name });
await guest.next('auth.ok');
guest.send({ t: 'room.join', code: code.toLowerCase() });
await guest.next('session.start', (m) => m.mode === 'pvp' && m.members.length === 3);
await a.next('peer.joined', (m) => m.member.user === guest.name);
guest.send({ t: 'relay', data: { k: 'hurt', user: a.name, dmg: 1, fx: 0, fz: 0 } });
await a.next('relay', (m) => m.from === guest.name && m.data.k === 'hurt');
step('a guest joins a PvP room by code mid-match and lands a blow');
guest.ws.close();

a.ws.close();
await b.next('peer.left', (m) => m.user === a.name);
const again = await player();
again.send({ t: 'resume', token });
await again.next('auth.ok');
step('leaver announced, sign-in resumes');
again.ws.close();
b.ws.close();
