"""Generate concept art for characters with SDXL in a running ComfyUI.

python tools/comfy/concepts.py frost [ember ...] [--seeds 3]
Writes assets/concepts/<name>_<seed>.png
"""
import argparse
import random
from pathlib import Path

from characters import COMPANIONS, HEROES, NEGATIVE, NEGATIVE_HERO, STYLE
from comfy import download, run

OUT = Path(__file__).resolve().parents[2] / "assets" / "concepts"


MODELS = {
    "sd15": ("sd15_fp16.safetensors", 512, 768, 28, 7.0),
    "sdxl": ("sd_xl_base_1.0.safetensors", 832, 1216, 30, 6.5),
}


def workflow(prompt, seed, model="sd15", negative=NEGATIVE):
    ckpt, w, h, steps, cfg = MODELS[model]
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": ckpt}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["1", 1]}},
        "4": {"class_type": "EmptyLatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "5": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0],
                "seed": seed, "steps": steps, "cfg": cfg, "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": 1.0,
            },
        },
        "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SaveImage", "inputs": {"images": ["6", 0], "filename_prefix": "lophidonia_concept"}},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="+")
    ap.add_argument("--seeds", type=int, default=3)
    ap.add_argument("--model", default="sd15", choices=list(MODELS))
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    all_chars = {**HEROES, **COMPANIONS}
    for name in a.names:
        prompt = f"{all_chars[name]}, {STYLE}"
        for _ in range(a.seeds):
            seed = random.randint(1, 2**31)
            outputs = run(workflow(prompt, seed, a.model, NEGATIVE_HERO if name in HEROES else NEGATIVE))
            img = next(o["images"][0] for o in outputs.values() if "images" in o)
            dest = OUT / f"{name}_{a.model}_{seed}.png"
            download(img, dest)
            print("SAVED", dest)


if __name__ == "__main__":
    main()
