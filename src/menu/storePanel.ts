import { MATERIALS, RECIPES, type Material } from '../data/crafting';
import { PLAYABLE_HEROES as HEROES } from '../data/roster';
import { ART, LOFI_DECIMALS, breedFee } from '../economy/chain';
import { COSMETIC_TYPE, HORSE_TYPE } from '../economy/chain';
import { createEconomyClient, type Inventory } from '../economy/economy';
import { MIST, royaltyFor, type Listing } from '../economy/market';
import { owned } from '../economy/owned';
import { browserWallets, gameWallet, type Wallet } from '../economy/wallet';
import { net } from '../net/client';
import type { Perk, ServerMsg } from '../net/protocol';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lofiText = (n: bigint) => (Number(n / (LOFI_DECIMALS / 100n)) / 100).toLocaleString();
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;
const sui = (n: bigint) => (Number((n * 1000n) / MIST) / 1000).toLocaleString();
const artFor = (l: { type: string; item: string; coat?: number }) => (l.type === HORSE_TYPE ? `horse-${l.coat}` : l.item.replaceAll(':', '-'));
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const HORSE_SHARDS = 300;
const BREED_BASE = 150;
const DAILY_CLAIM = 1500;
const REMEMBER = 'lophidonia.wallet';
const RELICS = ['Hilt of Dawnsplitter', 'Blade of Dawnsplitter', 'Heart-stone of Dawnsplitter'];

/**
 * The Store tab: link a wallet, claim the day's Shards, buy skins and horses. Gas is paid by the game.
 * `onItems(items)` reports the shop items the linked wallet holds; `shards(n)` its Shard balance.
 */
export function mountStore(root: HTMLElement, onItems: (items: Set<string>) => void, shards: (n: number | null) => void) {
  let eco = createEconomyClient({ net });
  let perk: Perk | null = null;
  let inv: Inventory | null = null;
  let busy = '';
  let error = '';
  let notice = '';
  /** the two horses picked to breed */
  let pair: string[] = [];
  let season: Extract<ServerMsg, { t: 'season' }> | null = null;
  let pot: { pot: number; burned: number } | null = null;
  let materials: Record<string, number> = {};
  let market: Listing[] = [];
  let proceeds = 0n;

  async function act(label: string, fn: () => Promise<string | void>) {
    if (busy) return;
    busy = label;
    error = notice = '';
    draw();
    try {
      notice = (await fn()) ?? '';
      [inv, pot, market] = await Promise.all([eco.inventory(), eco.vault(), eco.market().catch(() => market)]);
      proceeds = await eco.proceeds(inv).catch(() => 0n);
      net.send({ t: 'season' });
      net.send({ t: 'materials' });
    } catch (e) {
      error = (e as Error).message;
    }
    busy = '';
    report();
    draw();
  }

  function report() {
    owned.horses = inv?.horses ?? [];
    onItems(new Set(inv?.items ?? []));
    shards(inv ? inv.shards : null);
  }

  const link = (w: () => Promise<Wallet> | Wallet) =>
    act('link', async () => {
      const wallet = await w();
      perk = await eco.link(wallet);
      localStorage.setItem(REMEMBER, wallet.kind);
    });

  function breedButton() {
    const [a, b] = pair.map((id) => inv!.horses.find((h) => h.id === id)!);
    if (!a || !b) return `<p class="st-hint">Tick two horses to breed a foal. Each foal doubles the next fee for its busier parent.</p>`;
    const fee = breedFee(BREED_BASE, a, b);
    return `<button type="button" data-act="breed" ${inv!.shards >= fee && !busy ? '' : 'disabled'}>${
      busy === 'breed' ? 'Breeding…' : `Breed ${esc(a.name)} and ${esc(b.name)} for ${fee.toLocaleString()} Shards`
    }</button>`;
  }

  function draw() {
    const s = net.state;
    if (!s.connected || !s.user) {
      root.innerHTML = `<p class="panel-note">Sign in under Multiplayer to earn Shards on expeditions and spend them here.</p>
        <button type="button" data-tab="online">Go to Multiplayer</button>`;
      root.querySelector('[data-tab]')!.addEventListener('click', () => (root.closest('.menu')!.querySelector('.tab[data-tab="online"]') as HTMLElement).click());
      return;
    }
    const w = eco.wallet;
    if (!w || !inv) {
      const extensions = browserWallets();
      root.innerHTML = `
        <p class="panel-note">Your Shards, skins and horses live in a Sui wallet. The game pays every fee, so a new wallet works straight away.</p>
        <button class="ol-primary" type="button" data-act="game" ${busy ? 'disabled' : ''}>${busy ? 'Linking…' : 'Use the game wallet'}</button>
        ${extensions.length ? `<h3 class="ol-head">Or a wallet you already have</h3>
          <div class="st-wallets">${extensions
            .map((x, i) => `<button type="button" data-ext="${i}" ${busy ? 'disabled' : ''}><img src="${esc(x.icon)}" alt="">${esc(x.name)}</button>`)
            .join('')}</div>` : ''}
        <p class="ol-error" role="alert">${esc(error)}</p>`;
      root.querySelector('[data-act="game"]')!.addEventListener('click', () => link(() => gameWallet()));
      root.querySelectorAll<HTMLButtonElement>('[data-ext]').forEach((b) =>
        b.addEventListener('click', () => link(() => extensions[Number(b.dataset.ext)].connect())),
      );
      return;
    }

    const claimable = Math.min(s.points, DAILY_CLAIM);
    const has = new Set(inv.items);
    const skins = HEROES.flatMap((h) => h.skins.filter((k) => k.item).map((k) => ({ hero: h, skin: k })));
    const off = busy ? 'disabled' : '';
    const sellable = [
      ...inv.cosmetics.map((c) => ({ id: c.id, type: COSMETIC_TYPE, name: c.name })),
      ...inv.horses.map((h) => ({ id: h.id, type: HORSE_TYPE, name: `${h.name} (horse)` })),
    ];
    const afford = (k: (typeof skins)[number]['skin']) => (k.lofi ? inv!.lofi >= BigInt(k.lofi) * LOFI_DECIMALS : inv!.shards >= k.shards!);
    root.innerHTML = `
      <div class="ol-me"><span>${esc(w.name)} <strong>${short(w.address)}</strong></span>
        ${perk?.dailyCapBonus ? `<em class="st-perk">Mystic Yeti holder, +${perk.dailyCapBonus} daily</em>` : ''}</div>
      <div class="st-balance">
        <span class="st-shards"><strong>${inv.shards.toLocaleString()}</strong> Shards</span>
        <button class="ol-primary" type="button" data-act="claim" ${claimable && !busy ? '' : 'disabled'}>${
          busy === 'claim' ? 'Claiming…' : claimable ? `Claim ${claimable.toLocaleString()} Shards` : 'Nothing to claim'
        }</button>
        <p class="st-hint">${claimable ? `From ${s.points.toLocaleString()} expedition points. One claim a day.` : 'Defeat foes on expeditions to earn points.'}</p>
        <span class="st-shards st-lofi"><strong>${lofiText(inv.lofi)}</strong> LOFI</span>
        <button type="button" data-act="drip" ${off}>${busy === 'drip' ? 'Getting LOFI…' : 'Get 1,000 test LOFI'}</button>
        <p class="st-hint">Testnet stand-in for $LOFI, free from the faucet. Premium skins cost LOFI: a fifth is burned and the rest funds the season prizes.</p>
      </div>
      <p class="ol-error" role="alert">${esc(error)}</p>
      ${notice ? `<p class="st-notice" role="status">${esc(notice)}</p>` : ''}

      <h3 class="ol-head">Skins <span>${skins.filter((x) => has.has(x.skin.item!)).length} / ${skins.length}</span></h3>
      <ul class="ol-list st-items">${skins
        .map(({ hero, skin }) => {
          const mine = has.has(skin.item!);
          return `<li><span class="st-swatch" style="--a:${skin.swatch[0]};--b:${skin.swatch[1]}"></span>
            <span class="st-name"><strong>${esc(hero.name)}</strong> ${esc(skin.name)}</span>
            ${mine ? '<em>Owned</em>' : `<button type="button" data-buy="${esc(skin.item!)}" ${afford(skin) ? off : 'disabled'}>${
              busy === skin.item ? 'Buying…' : skin.lofi ? `${skin.lofi} LOFI` : `${skin.shards} Shards`
            }</button>`}</li>`;
        })
        .join('')}</ul>

      <h3 class="ol-head">Season ${season?.season ?? ''} <span>${pot ? `${pot.pot.toLocaleString()} LOFI pot` : ''}</span></h3>
      <ol class="ol-list st-board">${
        season?.top.length
          ? season.top
              .map((r, i) => `<li${r.user === s.user ? ' class="is-me"' : ''}><span class="st-rank">${i + 1}</span><strong>${esc(r.user)}</strong><span class="ol-hero">${r.points.toLocaleString()} pts</span></li>`)
              .join('')
          : '<li class="ol-empty">No points this season yet.</li>'
      }</ol>
      <p class="st-hint">${season?.me ? `You are ${ordinal(season.me.rank)} with ${season.me.points.toLocaleString()} points. ` : ''}At season end half the pot goes to the top three players with a linked wallet, 50/30/20.${
        pot?.burned ? ` ${pot.burned.toLocaleString()} LOFI burned so far.` : ''
      }</p>

      <h3 class="ol-head">Relics <span>${inv.relics.length} / ${RELICS.length}</span></h3>
      <ul class="ol-list">${RELICS.map((name, i) =>
        `<li><strong>${esc(name)}</strong>${
          inv!.relics.includes(i + 1)
            ? '<em class="ol-acts">Owned</em>'
            : `<span class="ol-acts"><button type="button" data-relic="${i + 1}" ${off}>${busy === `relic${i + 1}` ? 'Claiming…' : 'Claim'}</button></span>`
        }</li>`,
      ).join('')}</ul>
      <p class="st-hint">Find the pieces of Dawnsplitter in the story, then keep them on Sui.</p>

      <h3 class="ol-head">Crafting</h3>
      <p class="st-hint">${
        Object.keys(materials).length
          ? (Object.keys(MATERIALS) as Material[]).map((m) => `${MATERIALS[m]} ${materials[m] ?? 0}`).join(', ')
          : 'Hunt game and gather it to collect fur, hide, bone and antler.'
      }</p>
      <ul class="ol-list st-items">${RECIPES.map((r) => {
        const can = Object.entries(r.cost).every(([m, n]) => (materials[m] ?? 0) >= n!);
        const count = inv!.items.filter((i) => i === r.item).length;
        return `<li><img class="st-art" src="${ART}${r.item.replace(':', '-')}" alt="" loading="lazy"><span class="st-name"><strong>${esc(r.name)}</strong> ${r.kind === 'tack' ? 'Horse tack' : 'Gear'}${count ? `, ${count} owned` : ''}<br>
          <small>${Object.entries(r.cost).map(([m, n]) => `${n} ${MATERIALS[m as Material]}`).join(', ')}</small></span>
          <button type="button" data-craft="${r.id}" ${can ? off : 'disabled'}>${busy === `craft${r.id}` ? 'Crafting…' : 'Craft'}</button></li>`;
      }).join('')}</ul>

      <h3 class="ol-head">Stable <span>${inv.horses.length}</span></h3>
      <ul class="ol-list st-horses">${inv.horses
        .map(
          (h) => `<li><label><input type="checkbox" data-pick="${h.id}" ${pair.includes(h.id) ? 'checked' : ''} ${busy ? 'disabled' : ''}>
            <img class="st-art" src="${ART}horse-${h.coat}" alt="" loading="lazy"><strong>${esc(h.name)}</strong></label><span class="ol-hero">Gen ${h.generation} / Speed ${h.speed} / Stamina ${h.stamina}${
              h.foals ? ` / ${h.foals} foal${h.foals > 1 ? 's' : ''}` : ''
            }</span></li>`,
        )
        .join('') || '<li class="ol-empty">No horses yet.</li>'}</ul>
      ${inv.horses.length > 1 ? breedButton() : ''}
      <button type="button" data-act="horse" ${inv.shards >= HORSE_SHARDS ? off : 'disabled'}>${
        busy === 'horse' ? 'Buying…' : `Buy a horse for ${HORSE_SHARDS} Shards`
      }</button>

      <h3 class="ol-head">Market <span>${market.length} for sale</span></h3>
      <ul class="ol-list st-items">${
        market
          .map((l) => {
            const mine = l.kiosk === inv!.kiosk?.id;
            const total = l.price + royaltyFor(l.price);
            return `<li><img class="st-art" src="${ART}${artFor(l)}" alt="" loading="lazy"><span class="st-name"><strong>${esc(l.name)}</strong><br><small>${sui(l.price)} SUI${mine ? ', yours' : ''}</small></span>${
              mine
                ? `<button type="button" data-delist="${l.id}" ${off}>${busy === `delist${l.id}` ? 'Delisting…' : 'Delist'}</button>`
                : `<button type="button" data-market="${l.id}" ${inv!.sui > total ? off : 'disabled'}>${busy === `market${l.id}` ? 'Buying…' : `Buy ${sui(total)} SUI`}</button>`
            }</li>`;
          })
          .join('') || '<li class="ol-empty">Nothing for sale yet. List a skin, crafted item or horse below.</li>'
      }</ul>
      ${sellable.length ? `<form class="st-sell">
        <select name="item" aria-label="Item to sell">${sellable.map((x) => `<option value="${x.id}|${x.type}">${esc(x.name)}</option>`).join('')}</select>
        <input name="price" type="number" min="0.001" step="0.001" value="0.5" aria-label="Price in SUI"> <span>SUI</span>
        <button type="submit" ${off}>${busy === 'sell' ? 'Listing…' : 'List for sale'}</button>
      </form>` : ''}
      <p class="st-hint">Sales pay a 5% royalty to the game. Your wallet holds ${sui(inv.sui)} SUI${
        inv.sui ? '' : `; buying takes testnet SUI from <a href="https://faucet.sui.io/?address=${w.address}" target="_blank" rel="noopener">the faucet</a>`
      }.</p>
      ${proceeds ? `<button type="button" data-act="withdraw" ${off}>${busy === 'withdraw' ? 'Collecting…' : `Collect ${sui(proceeds)} SUI from sales`}</button>` : ''}`;

    root.querySelector('[data-act="claim"]')!.addEventListener('click', () =>
      act('claim', async () => `Claimed ${(await eco.claimShards()).amount.toLocaleString()} Shards.`),
    );
    root.querySelectorAll<HTMLButtonElement>('[data-craft]').forEach((b) => {
      const recipe = RECIPES.find((r) => r.id === Number(b.dataset.craft))!;
      b.addEventListener('click', () =>
        act(`craft${recipe.id}`, async () => {
          await eco.craft(recipe.id);
          return `Crafted the ${recipe.name}. It is yours to keep or trade.`;
        }),
      );
    });
    root.querySelector<HTMLFormElement>('.st-sell')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target as HTMLFormElement);
      const [id, type] = String(f.get('item')).split('|');
      const price = BigInt(Math.round(Number(f.get('price')) * 1000)) * (MIST / 1000n);
      if (price <= 0n) return;
      act('sell', async () => {
        await eco.sell(inv!, id, type, price);
        return `Listed for ${sui(price)} SUI.`;
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-market]').forEach((b) => {
      const l = market.find((x) => x.id === b.dataset.market)!;
      b.addEventListener('click', () =>
        act(`market${l.id}`, async () => {
          await eco.buyListing(l);
          return `Bought ${l.name}.`;
        }),
      );
    });
    root.querySelectorAll<HTMLButtonElement>('[data-delist]').forEach((b) => {
      const l = market.find((x) => x.id === b.dataset.delist)!;
      b.addEventListener('click', () =>
        act(`delist${l.id}`, async () => {
          await eco.delist(inv!, l);
          return `${l.name} is back in your wallet.`;
        }),
      );
    });
    root.querySelector('[data-act="withdraw"]')?.addEventListener('click', () =>
      act('withdraw', async () => {
        await eco.withdraw(inv!);
        return 'Collected your sales.';
      }),
    );
    root.querySelector('[data-act="drip"]')!.addEventListener('click', () =>
      act('drip', async () => {
        await eco.drip();
        return 'Added 1,000 test LOFI.';
      }),
    );
    root.querySelector('[data-act="horse"]')!.addEventListener('click', () =>
      act('horse', async () => {
        await eco.buyHorse(inv!, HORSE_SHARDS);
        return 'A new horse is in your stable.';
      }),
    );
    root.querySelectorAll<HTMLInputElement>('[data-pick]').forEach((c) =>
      c.addEventListener('change', () => {
        pair = c.checked ? [...pair, c.dataset.pick!].slice(-2) : pair.filter((id) => id !== c.dataset.pick);
        draw();
      }),
    );
    root.querySelector('[data-act="breed"]')?.addEventListener('click', () =>
      act('breed', async () => {
        const [a, b] = pair.map((id) => inv!.horses.find((h) => h.id === id)!);
        await eco.breed(inv!, breedFee(BREED_BASE, a, b), a.id, b.id);
        pair = [];
        return `${a.name} and ${b.name} had a foal.`;
      }),
    );
    root.querySelectorAll<HTMLButtonElement>('[data-relic]').forEach((b) => {
      const kind = Number(b.dataset.relic);
      b.addEventListener('click', () =>
        act(`relic${kind}`, async () => {
          await eco.claimRelic(kind);
          return `${RELICS[kind - 1]} is in your wallet.`;
        }),
      );
    });
    root.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((b) =>
      b.addEventListener('click', () => {
        const x = skins.find((k) => k.skin.item === b.dataset.buy)!;
        act(x.skin.item!, async () => {
          if (x.skin.lofi) await eco.buyWithLofi(inv!, x.skin.item!, x.skin.lofi);
          else await eco.buy(inv!, x.skin.item!, x.skin.shards!);
          return `${x.hero.name} ${x.skin.name} is yours. Pick it under Hero.`;
        });
      }),
    );
  }

  const off = net.on((m) => {
    if (m.t === 'auth.ok') {
      eco = createEconomyClient({ net });
      perk = inv = season = pot = null;
      materials = {};
      report();
      if (localStorage.getItem(REMEMBER) === 'game') link(() => gameWallet());
      else draw();
    } else if (m.t === 'materials') {
      materials = m.have;
      draw();
    } else if (m.t === 'season') {
      season = m;
      draw();
    } else if (m.t === 'auth.err' || m.t === 'err' || m.t === 'points') draw();
  });
  draw();
  if (net.state.user && localStorage.getItem(REMEMBER) === 'game') link(() => gameWallet());

  return {
    dispose: () => {
      off();
      root.innerHTML = '';
    },
  };
}
