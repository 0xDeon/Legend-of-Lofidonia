import type * as THREE from 'three/webgpu';
import type { GLTFLoaderPlugin, GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';

type Entry = { texture: Promise<THREE.Texture>; users: number; loaded?: THREE.Texture };

/**
 * Textures that outfit pieces reference by URI (pieces/textures/*.jpg), loaded once however many pieces use them.
 * Each worn piece retains the textures it uses and releases them when it comes off; the last release frees the
 * GPU copy. Embedded textures are not shared: their piece owns them.
 */
const byUrl = new Map<string, Entry>();
const urlOf = new WeakMap<THREE.Texture, string>();

export function sharedTexturesPlugin(parser: GLTFParser): GLTFLoaderPlugin {
  return {
    name: 'LOPHIDONIA_shared_textures',
    loadTexture(index: number) {
      const json = parser.json as { textures: { source?: number }[]; images: { uri?: string }[] };
      const src = json.textures[index]?.source;
      const uri = src === undefined ? undefined : json.images[src]?.uri;
      if (!uri || uri.startsWith('data:')) return null;
      const url = new URL(uri, new URL(parser.options.path, location.href)).href;
      let e = byUrl.get(url);
      if (!e) {
        const p = (parser.loadTextureImage(index, src!, parser.textureLoader) as Promise<THREE.Texture>).then((t) => {
          urlOf.set(t, url);
          e!.loaded = t;
          return t;
        });
        e = { texture: p, users: 0 };
        byUrl.set(url, e);
        p.catch(() => byUrl.delete(url));
      }
      return e.texture;
    },
  } as GLTFLoaderPlugin;
}

export const isShared = (t: THREE.Texture) => urlOf.has(t);

export function retain(t: THREE.Texture) {
  const e = byUrl.get(urlOf.get(t) ?? '');
  if (e) e.users++;
}

export function release(t: THREE.Texture) {
  const url = urlOf.get(t);
  const e = url ? byUrl.get(url) : undefined;
  if (!e || --e.users > 0) return;
  byUrl.delete(url!);
  t.dispose();
}

/** Shared textures alive now, with how many worn pieces use each (dev panel, tests). */
export function sharedTextureStats() {
  return [...byUrl].map(([url, e]) => {
    const img = e.loaded?.image as { width: number; height: number } | undefined;
    return { url, users: e.users, size: img ? [img.width, img.height] : null };
  });
}
