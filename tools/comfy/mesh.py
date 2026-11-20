"""Image -> 3D mesh with Hunyuan3D-2 mini in a running ComfyUI.

python tools/comfy/mesh.py IMAGE.png OUT.glb [--steps 30] [--octree 256] [--seed N]
The image should be a single character on a plain/transparent background.
"""
import argparse
import random
import tempfile
from pathlib import Path

from PIL import Image

from comfy import download, run, upload_image


def prep(path: str) -> str:
    """Flatten transparency onto white, square-pad, 1024px. Returns temp PNG path."""
    im = Image.open(path).convert("RGBA")
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    bg.alpha_composite(im)
    rgb = bg.convert("RGB")
    side = max(rgb.size)
    sq = Image.new("RGB", (side, side), (255, 255, 255))
    sq.paste(rgb, ((side - rgb.width) // 2, (side - rgb.height) // 2))
    out = Path(tempfile.gettempdir()) / f"lophi_{Path(path).stem}.png"
    sq.resize((1024, 1024), Image.LANCZOS).save(out)
    return str(out)


def workflow(image_name: str, seed: int, steps: int, octree: int):
    return {
        "1": {"class_type": "ImageOnlyCheckpointLoader", "inputs": {"ckpt_name": "hunyuan3d-dit-v2-mini.safetensors"}},
        "2": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "3": {"class_type": "CLIPVisionEncode", "inputs": {"clip_vision": ["1", 1], "image": ["2", 0], "crop": "none"}},
        "4": {"class_type": "Hunyuan3Dv2Conditioning", "inputs": {"clip_vision_output": ["3", 0]}},
        "5": {"class_type": "EmptyLatentHunyuan3Dv2", "inputs": {"resolution": 3072, "batch_size": 1}},
        "6": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["1", 0], "shift": 1.0}},
        "7": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["6", 0], "positive": ["4", 0], "negative": ["4", 1], "latent_image": ["5", 0],
                "seed": seed, "steps": steps, "cfg": 5.0, "sampler_name": "euler", "scheduler": "normal", "denoise": 1.0,
            },
        },
        "8": {"class_type": "VAEDecodeHunyuan3D", "inputs": {"samples": ["7", 0], "vae": ["1", 2], "num_chunks": 8000, "octree_resolution": octree}},
        "9": {"class_type": "VoxelToMesh", "inputs": {"voxel": ["8", 0], "algorithm": "surface net", "threshold": 0.6}},
        "10": {"class_type": "SaveGLB", "inputs": {"mesh": ["9", 0], "filename_prefix": "mesh/lophidonia"}},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("out")
    ap.add_argument("--steps", type=int, default=30)
    ap.add_argument("--octree", type=int, default=256)
    ap.add_argument("--seed", type=int, default=None)
    a = ap.parse_args()
    name = upload_image(prep(a.image))
    seed = a.seed if a.seed is not None else random.randint(1, 2**31)
    outputs = run(workflow(name, seed, a.steps, a.octree), timeout=3600)
    files = [f for o in outputs.values() for key in ("3d", "meshes", "files", "glb") for f in o.get(key, [])]
    if not files:
        raise SystemExit(f"no mesh in outputs: {outputs}")
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    download(files[0], a.out)
    print("SAVED", a.out, "seed", seed)


if __name__ == "__main__":
    main()
