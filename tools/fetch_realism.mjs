// Downloads the realism slice's CC0 assets from Poly Haven into public/realism (gitignored).
// Usage: node tools/fetch_realism.mjs
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const OUT = 'public/realism';
const MODELS = { grass_medium_01: '1k', grass_medium_02: '1k', island_tree_01: '1k', boulder_01: '1k', rock_moss_set_01: '1k', celandine_01: '1k', dandelion_01: '1k', fern_02: '1k', flower_empodium: '1k', flower_gazania: '1k', flower_heliophila: '1k', flower_ursinia: '1k', periwinkle_plant: '1k', shrub_sorrel_01: '1k', namaqualand_stones_01: '1k', sand_rocks_small_01: '1k' };
// the biome scans are drawn into 1024 texture-array layers (src/realism/ground.ts), so 1k is all they need
const TEXTURES = { forrest_ground_01: '2k', aerial_grass_rock: '2k', snow_02: '1k', coast_sand_01: '1k', brown_mud_leaves_01: '1k', rock_face_03: '1k', gravel_floor_02: '1k', forest_leaves_02: '1k', ganges_river_pebbles: '1k' };
const HDRIS = { grasslands_sunset: '4k', kloofendal_48d_partly_cloudy_puresky: '4k', belfast_sunset_puresky: '4k', rogland_clear_night: '4k' };
const UA = { 'User-Agent': 'realism-slice-fetch' };

async function get(url, to) {
  if (existsSync(to)) return;
  mkdirSync(dirname(to), { recursive: true });
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  writeFileSync(to, Buffer.from(await r.arrayBuffer()));
  console.log('got', to);
}
const files = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA })).json();

for (const [id, res] of Object.entries(MODELS)) {
  const g = (await files(id)).gltf[res].gltf;
  await get(g.url, join(OUT, id, `${id}.gltf`));
  for (const [rel, f] of Object.entries(g.include)) await get(f.url, join(OUT, id, rel));
}
for (const [id, res] of Object.entries(TEXTURES)) {
  const f = await files(id);
  for (const [map, key] of [['diff', 'Diffuse'], ['nor', 'nor_gl'], ['arm', 'arm']]) await get(f[key][res].jpg.url, join(OUT, id, `${map}.jpg`));
}
for (const [id, res] of Object.entries(HDRIS)) {
  const f = await files(id);
  await get(f.hdri[res].hdr.url, join(OUT, `${id}.hdr`));
  // low and medium show the sky at half size: they load this one (src/realism/sky.ts skyFile)
  await get(f.hdri['2k'].hdr.url, join(OUT, `${id}_2k.hdr`));
}
