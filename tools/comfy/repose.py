"""Redraw a concept in a clean A-pose (arms clear of the body) with SD1.5 + OpenPose ControlNet.

python tools/comfy/repose.py CONCEPT.png OUT.png --family frost [--denoise 0.75] [--seed N]
Img2img from the concept keeps its colours and outfit; the pose skeleton opens up the arms so
Hunyuan3D builds separate limbs that rig and animate cleanly.
"""
import argparse
import re
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

from characters import HEROES, NEGATIVE_HERO, STYLE
from comfy import download, run, upload_image

W, H = 512, 768
# OpenPose COCO-18, front view (person's right = image left). Stocky yeti proportions, arms ~30 deg out.
KP = [
    (256, 150), (256, 215), (172, 228), (124, 345), (100, 458), (340, 228), (388, 345), (412, 458),
    (210, 440), (204, 580), (204, 716), (302, 440), (308, 580), (308, 716),
    (240, 136), (272, 136), (222, 146), (290, 146),
]
LIMBS = [(1, 2), (1, 5), (2, 3), (3, 4), (5, 6), (6, 7), (1, 8), (8, 9), (9, 10), (1, 11), (11, 12), (12, 13),
         (1, 0), (0, 14), (14, 16), (0, 15), (15, 17)]
COLORS = [(255, 0, 0), (255, 85, 0), (255, 170, 0), (255, 255, 0), (170, 255, 0), (85, 255, 0), (0, 255, 0),
          (0, 255, 85), (0, 255, 170), (0, 255, 255), (0, 170, 255), (0, 85, 255), (0, 0, 255), (85, 0, 255),
          (170, 0, 255), (255, 0, 255), (255, 0, 170), (255, 0, 85)]


def pose_image() -> str:
    im = Image.new("RGB", (W, H), (0, 0, 0))
    d = ImageDraw.Draw(im)
    for i, (a, b) in enumerate(LIMBS):
        d.line([KP[a], KP[b]], fill=tuple(int(c * 0.6) for c in COLORS[i]), width=8)
    for i, p in enumerate(KP):
        d.ellipse([p[0] - 5, p[1] - 5, p[0] + 5, p[1] + 5], fill=COLORS[i])
    out = Path(tempfile.gettempdir()) / "lophi_apose.png"
    im.save(out)
    return str(out)


def workflow(concept: str, pose: str, prompt: str, seed: int, denoise: float):
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "sd15_fp16.safetensors"}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": NEGATIVE_HERO + ", arms raised, arms touching body", "clip": ["1", 1]}},
        "4": {"class_type": "LoadImage", "inputs": {"image": concept}},
        "5": {"class_type": "ImageScale", "inputs": {"image": ["4", 0], "upscale_method": "lanczos", "width": W, "height": H, "crop": "center"}},
        "6": {"class_type": "VAEEncode", "inputs": {"pixels": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "LoadImage", "inputs": {"image": pose}},
        "8": {"class_type": "ControlNetLoader", "inputs": {"control_net_name": "control_v11p_sd15_openpose_fp16.safetensors"}},
        "9": {
            "class_type": "ControlNetApplyAdvanced",
            "inputs": {"positive": ["2", 0], "negative": ["3", 0], "control_net": ["8", 0], "image": ["7", 0],
                       "strength": 1.0, "start_percent": 0.0, "end_percent": 1.0},
        },
        "10": {
            "class_type": "KSampler",
            "inputs": {"model": ["1", 0], "positive": ["9", 0], "negative": ["9", 1], "latent_image": ["6", 0],
                       "seed": seed, "steps": 30, "cfg": 7.0, "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": denoise},
        },
        "11": {"class_type": "VAEDecode", "inputs": {"samples": ["10", 0], "vae": ["1", 2]}},
        "12": {"class_type": "SaveImage", "inputs": {"images": ["11", 0], "filename_prefix": "lophidonia_repose"}},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("concept")
    ap.add_argument("out")
    ap.add_argument("--family", required=True)
    ap.add_argument("--denoise", type=float, default=0.75)
    ap.add_argument("--seed", type=int)
    a = ap.parse_args()
    seed = a.seed if a.seed is not None else int(re.findall(r"(\d+)\.png$", a.concept)[0])
    prompt = f"{HEROES[a.family]}, A-pose, standing straight, arms held down and slightly away from the body, {STYLE}"
    outputs = run(workflow(upload_image(a.concept), upload_image(pose_image()), prompt, seed, a.denoise))
    img = next(o["images"][0] for o in outputs.values() if "images" in o)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    download(img, a.out)
    print("REPOSED", a.out)


if __name__ == "__main__":
    main()
