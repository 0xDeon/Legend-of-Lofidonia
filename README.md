# Lophidonia

![Lophidonia: Lofi the Yeti and his party at sunset](public/brand/banner.jpg)

An open-world action RPG in the browser, starring Lofi the Yeti. Pick a hero and hunt down the pieces of Dawnsplitter, the only blade that can wound the demon lord Malvoryn. Play alone or with up to three friends. Skins, horses, crafted gear and relics are yours to keep on Sui.

Built with three.js (WebGPU, with a WebGL fallback) and TypeScript for Lofi the Yeti's CLAY Hackathon III on Sui.

**Play:** [lophidonia.vercel.app](https://lophidonia.vercel.app)

![Lofi in the Spider Lily Field on the way to Frostfall Village, with the quest tracker, spell bar and minimap](docs/screenshots/gameplay.jpg)

## Try it as a judge

You need a desktop browser with WebGPU or WebGL 2 (Chrome or Edge work best). You do not need a wallet or any SUI.

1. Open [lophidonia.vercel.app](https://lophidonia.vercel.app) and choose **Story mode**. The yellow marker leads you to Hollis the Smith; press T to talk. The first load downloads the whole valley, so give it a minute or two. If it runs slowly, pick a lower preset under the gear icon.
2. Back in the menu, open **Multiplayer**, type a name and press **Create a room**. Send the code to a friend (or open a second browser and enter it there), then start **PvP** to fight each other, or **Expedition**, where foes and game you take earn points.
3. Open **Store** to link a game wallet, claim your points as Shards on Sui testnet, and spend them. The game pays the gas.

## The game

- **Story.** Six chapters, from *The Broken Blade* in Frostfall Village through the Whispering Greenwood, the Ember Flats and the Frozen Icelands to *The Forge* and *The Unmasking*. Talk to villagers, fight through camps and collect the three pieces of Dawnsplitter.
- **Heroes.** Lofi, Eve and Drifter, each with their own stats, ability and emote. Eve and Drifter can be dressed piece by piece from a wardrobe in the Locker.
- **Combat.** Fists, sword and shield, war hammer, axe and bow, with combos, heavy attacks, blocking, rolls and dives. Nine spells, including fire, Crimson Domain, tornado, singularity and thunder, can burn, cut, shatter and tear up the ground, trees and houses.
- **The world.** A large valley of forests, meadows, rivers and snowfields, with a day and night cycle and weather. You can climb rock faces, swim and dive, hunt wildlife by sneaking up or with the bow, and ride horses from the stables or whistle for yours.
- **Multiplayer.** Create a room, share its five-letter code, and up to four of you play in the same world: PvP with every weapon and spell, the story, or an expedition. No account needed; make one to keep friends and points.
- **Graphics presets** from low to ultra, chosen for your hardware, so the game runs on laptops and phones as well as gaming PCs.

<p>
  <img src="docs/screenshots/menu.jpg" width="49%" alt="Main menu with Lofi on the stage, Story mode and Multiplayer buttons">
  <img src="docs/screenshots/store.jpg" width="49%" alt="The Store tab with a linked game wallet, Shard and LOFI balances, and skins for sale">
</p>

## Sui economy

Gameplay runs off-chain. What you earn becomes yours on Sui testnet, and the game pays every gas fee. A new player can go from nothing to owning a skin without installing a wallet or holding any SUI.

| Piece | On chain | How you get it |
|---|---|---|
| **Shards** | `Token<SHARD>`, a closed-loop token: it can't be sold or sent, only spent in the game | Defeat foes and hunt on expeditions, then claim once a day (up to 1,500) |
| **Skins** | `Cosmetic` NFTs, tradable in a Kiosk | Frostbound and Emberforged for Shards; Mystic for $LOFI |
| **Horses** | `Horse` NFTs with coat, speed and stamina | Buy for Shards, or breed two. Each foal doubles the next breeding fee for its busier parent |
| **Crafted gear and tack** | `Cosmetic` NFTs | Gather hunted game into fur, hide, bone and antler, then craft a saddle, bridle, mantle or charm |
| **Dawnsplitter relics** | Soulbound `Relic` objects, one per player | Find each piece in the story |
| **Season prizes** | `Vault<LOFI>` | Every $LOFI payment burns 20% to `0x0` and the rest funds the pot. At season end, half the pot goes to the top three players, split 50/30/20 |
| **Market** | Sui Kiosk with a transfer policy | List skins, gear and horses for SUI. Every sale pays a 5% royalty to the game |

Mystic Yeti holders get perks. When you link a wallet, the game reads your Mystic Yetis on mainnet (including those held in kiosks) and your $LOFI balance. Holding a Yeti raises your daily Shard cap by up to 500, depending on its rarity tier.

### Trust model

- The server never signs anything worth money for gameplay. It signs one-time vouchers (ed25519 over BCS) for Shards, relics and crafted items. The Move package checks the signature, the player, the expiry and a nonce that has to rise with every claim.
- The server limits what it will believe about gameplay. Kills are checked against how many foes each camp holds and how fast they respawn. Points and gathering have daily caps and rate limits.
- Gas sponsoring is restricted to an allowlist of calls in our package plus a few framework calls. It never spends the gas coin, and it only shares Kiosk objects. Each account gets 30 sponsored transactions an hour.
- $LOFI can't be minted by anyone, so the game only collects it, burns a share and pays out what the vault holds. Testnet uses `mock_lofi`, which has a free faucet.
- Item art is stored on Walrus testnet as a single quilt. Display V2 metadata points at it, including a per-coat image for every horse.

### Testnet deployment

| | ID |
|---|---|
| `lophidonia` package (types) | `0xb19ee7a8432ff43357896a9e98892abeac62b51cd112c98ca2333fe6c45e1575` |
| `lophidonia` v2 (calls) | `0x82c389fe86cdb886d63a9ac6171e14bc8f2162eb23f71ee4a45a7d185ba47c8d` |
| `mock_lofi` package | `0xaa334a2a36bed13b61e66158f7993e05a2e15171cf9c3860ab7f615ca98cf887` |

Every object ID (Shop, Shards, Issuer, Vault, transfer policies, Display objects and the Walrus quilt) is in [deployments/testnet.json](deployments/testnet.json).

## Controls

| | Keyboard and mouse | Gamepad (Xbox names) |
|---|---|---|
| Move, sprint, jump | WASD, Shift, Space | Left stick, L3, A |
| Camera | Mouse (click to capture it) | Right stick, R3 to zoom |
| Attack, heavy attack | Click or F, E | X or RT, Y |
| Block, aim the bow | Hold right mouse or V | Hold LT |
| Roll, crouch / slide / dive | R, C | B, LB |
| Weapons | 1–5 or Q | RB or d-pad left / right |
| Spells (hold to aim where you look, release to cast) | Z G Y U I O P N K | Hold RB with RT, X, Y, B, the d-pad or L3 |
| Talk, map, emotes | T, M (click the map to set a waypoint), B | D-pad down, View, d-pad up |
| Horse: mount or dismount, whistle | H, J | D-pad down, hold d-pad down |
| Menu tabs | Q and E | LB / RB |

The full list is shown in game.

## Running it

Requires Node 24 (the server runs TypeScript directly and uses `node:sqlite`).

```sh
npm install
node tools/fetch_realism.mjs   # CC0 textures, models and skies from Poly Haven into public/realism
npm run dev                    # the game with the multiplayer server, at http://localhost:5173
npm test                       # vitest
npm run build                  # type check and production build into dist/
npm run server                 # serves dist/ and the multiplayer server on port 8787
```

The game at lophidonia.vercel.app is a static build. Its accounts, multiplayer and Store run on the hub in `worker/`: the same server code on a Cloudflare Durable Object, with the database in the object's own SQLite. Anywhere else, the game looks for the hub on the host that served it, so `npm run server` still runs everything on one machine.

```sh
npx wrangler deploy -c worker/wrangler.jsonc                   # deploy the hub
npx wrangler secret put SIGNER_KEY -c worker/wrangler.jsonc    # and SPONSOR_KEY: the hex seeds from .secrets/
node scripts/check-hub.ts                                      # live check: accounts, party, wallet link, a gasless transaction
```

### Sui setup

The game finds its contracts in `deployments/testnet.json`. The server reads its keys from `.secrets/` (gitignored): `signer.key` signs vouchers and `sponsor.key` pays gas. Without them the server still runs, with on-chain features turned off.

| Script | What it does |
|---|---|
| `node scripts/publish.mjs` | Publishes `move/mock_lofi` and `move/lophidonia` and records the IDs |
| `node scripts/setup.ts` | Creates the voucher issuer, season vault, Display objects and horse prices, and creates the server keys |
| `node scripts/catalog.ts` | Puts the roster's Store skins, crafting recipes and relics on chain |
| `node scripts/art.ts` | Renders item art and stores it on Walrus |
| `node scripts/season.ts fund 500` / `pay` | Seeds the prize vault, or pays out the season and opens the next one |
| `npx vite-node scripts/e2e-store.ts`, `scripts/e2e-market.ts` | Live testnet checks of every Store and market flow, from a wallet with no SUI |

Move tests: `sui move test` in `move/lophidonia`. The claim tests use signatures produced by `server/voucher.ts`, so the TypeScript signer and the Move verifier are checked against each other.

## Project layout

```
src/
  game/        third-person play: movement, combat, weapons, bow, spells, enemies, horses, HUD
  world/       terrain, colliders, props, wind, wildlife and hunting
  realism/     sky, day cycle, weather, water, forests, meadows, biomes
  characters/  hero models, toon shading, fur, climbing and death animation
  story/       the chapters, steps and NPC dialogue
  menu/        main menu, hero picker, party, multiplayer and Store tabs
  net/         client and message protocol for the multiplayer server
  economy/     Sui transactions, wallets, Kiosk market
  engine/      renderer, post-processing, quality presets, loading, audio
  data/        roster, chapters, crafting recipes
server/        accounts, friends, parties, session relay, ledger, vouchers, gas sponsor
worker/        the same server on Cloudflare, for the hosted game
move/          lophidonia (Shards, shop, horses, relics, vault, royalty) and mock_lofi
scripts/       Sui publishing, setup, catalog, Walrus art, seasons, live checks
tools/         asset pipelines (Blender, Mixamo, Poly Haven, audio)
*.html         standalone dev pages: realism, wildlife, horse, underwater, preview
```

## Credits

Every third-party model, animation, texture, sound and library, with its author and licence, is listed in [CREDITS.md](CREDITS.md). Lofi the Yeti and Mystic Yetis belong to their creators.
