// Batch-download Mixamo emotes for Lophidonia.
// Paste into the DevTools console (F12 → Console) while signed in on https://www.mixamo.com .
// Uses your own session in your own browser; nothing is sent anywhere except Mixamo.
// Files land in your browser's Downloads folder as <name>.fbx (FBX, without skin, 30 fps).
(async () => {
  const EMOTES = [
    'Hip Hop Dancing', 'Gangnam Style', 'Chicken Dance', 'Thriller Part 1', 'Robot Hip Hop Dance',
    'Silly Dancing', 'Salsa Dancing', 'Flair', 'Twist Dance', 'Breakdance Uprock', 'Victory',
    'Cheering', 'Taunt', 'Flexing',
  ];
  const token = localStorage.getItem('access_token');
  if (!token) return console.error('Not signed in: open mixamo.com, sign in, then run again.');
  const H = { Authorization: `Bearer ${token}`, 'X-Api-Key': 'mixamo2', 'Content-Type': 'application/json', Accept: 'application/json' };
  const api = async (path, opts = {}) => {
    const r = await fetch(`https://www.mixamo.com/api/v1/${path}`, { headers: H, ...opts });
    if (!r.ok) throw new Error(`${path} -> ${r.status}`);
    return r.json();
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const { primary_character_id: character } = await api('characters/primary');
  console.log('Character', character);

  for (const name of EMOTES) {
    try {
      const search = await api(`products?page=1&limit=10&order=&type=Motion&query=${encodeURIComponent(name)}`);
      const hit = search.results.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? search.results[0];
      if (!hit) { console.warn('No result for', name); continue; }
      const product = await api(`products/${hit.id}?similar=0&character_id=${character}`);
      const g = product.details.gms_hash;
      const gms = {
        'model-id': g['model-id'],
        mirror: false,
        trim: g.trim,
        overdrive: 0,
        params: (g.params || []).map((p) => p[1]).join(','),
        'arm-space': g['arm-space'] ?? 0,
        inplace: false,
      };
      await api('animations/export', {
        method: 'POST',
        body: JSON.stringify({
          character_id: character,
          product_name: hit.name,
          type: 'Motion',
          preferences: { format: 'fbx7_2019', skin: 'false', fps: '30', reducekf: '0' },
          gms_hash: [gms],
        }),
      });
      let url = null;
      for (let i = 0; i < 60 && !url; i++) {
        await sleep(2000);
        const m = await api(`characters/${character}/monitor`);
        if (m.status === 'completed') url = m.job_result;
        if (m.status === 'failed') throw new Error('export failed');
      }
      if (!url) throw new Error('timed out');
      const blob = await (await fetch(url)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `mixamo_${hit.name.replace(/[^a-z0-9]+/gi, '_')}.fbx`;
      a.click();
      console.log('Downloaded', hit.name);
      await sleep(1500);
    } catch (e) {
      console.error('Failed', name, e.message);
    }
  }
  console.log('Done. Files are in your Downloads folder.');
})();
