import type * as THREE from 'three/webgpu';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const draco = new DRACOLoader().setDecoderPath('/draco/');
let shared: GLTFLoader | null = null;

/**
 * The glTF loader every model goes through: it decodes meshopt-compressed geometry and animation
 * (tools/compress_models.mjs) and Draco. One shared instance; pass a manager for a loader of its own
 * (e.g. one the loading screen does not wait for).
 */
export function gltfLoader(manager?: THREE.LoadingManager) {
  if (!manager && shared) return shared;
  const l = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
  if (!manager) shared = l;
  return l;
}
