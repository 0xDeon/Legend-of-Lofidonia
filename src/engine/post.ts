import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import {
  bitAnd, float, floatBitsToUint, mix, mrt, normalView, output, pass, renderOutput, sample, screenUV, select, uint, uniform, vec3, vec4,
  packNormalToRGB, unpackRGBToNormal,
} from 'three/tsl';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { quality } from './quality';
import { GRADE, realismGrade } from '../realism/grade';

/**
 * The picture after the scene is drawn: the scene renders in HDR (multisampled) with normals beside
 * the colour, then ground-truth ambient occlusion from depth and normals, bloom on the bright parts,
 * tone mapping, and a grade (contrast, saturation, lift and gain, vignette, a little grain).
 */

export type Post = {
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  setSize(width: number, height: number, ratio: number): void;
  settings: { debug: number; exposure: number; ao: number; bloom: number; contrast: number; saturation: number; vignette: number };
};

/** How golden the light is (0 day, 1 sunset), set by the world each frame; drives bloom and grade. */
export const postMood = { gold: uniform(0) };

/** NaN or infinity? Checked on the bits: shader compilers may assume floats are finite and fold `x != x` away. */
const finite = (v: Node<'float'>) => bitAnd(floatBitsToUint(v) as unknown as Node<'uint'>, uint(0x7f800000)).notEqual(uint(0x7f800000));
/** A non-finite channel becomes 0, so one bad pixel cannot spread through the bloom blur and black out the frame. */
const clean = (c: Node<'vec3'>) => vec3(select(finite(c.x), c.x, 0), select(finite(c.y), c.y, 0), select(finite(c.z), c.z, 0)).min(60000);

export function createPost(renderer: THREE.WebGPURenderer, samples: number): Post {
  const settings = { debug: 0, exposure: 0.75, ao: 0.85, bloom: 0.18, contrast: 1.08, saturation: 1.1, vignette: 0.35 };
  const u = {
    ao: uniform(settings.ao),
    contrast: uniform(settings.contrast),
    saturation: uniform(settings.saturation),
    vignette: uniform(settings.vignette),
    debug: uniform(0),
  };
  const pipeline = new THREE.RenderPipeline(renderer);
  let built: { scene: THREE.Scene; camera: THREE.Camera; key: string } | null = null;
  const key = () => `${quality().ao}|${quality().bloom}`;
  let bloomNode: ReturnType<typeof bloom> | null = null;

  function build(scene: THREE.Scene, camera: THREE.Camera) {
    built = { scene, camera, key: key() };
    const q = quality();
    const scenePass = pass(scene, camera, { samples });
    scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView) }));
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const nrm = scenePass.getTextureNode('normal');
    let occ: Node<'float'> = float(1);
    if (q.ao) {
      const aoPass = ao(depth, sample((uv) => unpackRGBToNormal(nrm.sample(uv))), camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 1.2;
      const o = aoPass.getTextureNode().sample(screenUV).r;
      occ = select(finite(o), o, 1);
    }
    const lit = vec4(clean(color.rgb as unknown as Node<'vec3'>).mul(mix(float(1), occ, u.ao)), color.a);
    // bloom and grade from the realism page, blended from its day look to its golden-hour look
    bloomNode = q.bloom ? bloom(lit, GRADE.day.bloom[0], GRADE.day.bloom[1], GRADE.day.bloom[2]) : null;
    const mapped = renderOutput(bloomNode ? lit.add(bloomNode) : lit) as unknown as Node<'vec4'>;
    const graded = mix(realismGrade(mapped, 'day') as unknown as Node<'vec4'>, realismGrade(mapped, 'golden') as unknown as Node<'vec4'>, postMood.gold);
    pipeline.outputNode = mix(graded, vec4(vec3(occ), 1), u.debug);
    pipeline.outputColorTransform = false;
    pipeline.needsUpdate = true;
  }

  return {
    settings,
    setSize() {
      // the pipeline's passes follow the renderer's size and pixel ratio
    },
    render(scene, camera) {
      if (!built || built.scene !== scene || built.camera !== camera || built.key !== key()) build(scene, camera);
      renderer.toneMappingExposure = settings.exposure;
      u.ao.value = settings.ao;
      u.contrast.value = settings.contrast;
      u.saturation.value = settings.saturation;
      u.vignette.value = settings.vignette;
      u.debug.value = settings.debug > 0.5 ? 1 : 0;
      if (bloomNode) {
        const g = postMood.gold.value;
        const b = (i: number) => GRADE.day.bloom[i] + (GRADE.golden.bloom[i] - GRADE.day.bloom[i]) * g;
        bloomNode.strength.value = b(0);
        bloomNode.radius.value = b(1);
        bloomNode.threshold.value = b(2);
      }
      pipeline.render();
    },
  };
}
