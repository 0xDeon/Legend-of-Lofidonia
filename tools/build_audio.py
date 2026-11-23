"""Convert the CC0 sound sources in assets/audio into compact game files in public/audio.

python tools/build_audio.py
One-shots become mono 96 kbps MP3 trimmed of silence; loops stay stereo; music is 128 kbps.
Sources: see docs/audio.md.
"""
import glob
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "audio"
OUT = ROOT / "public" / "audio"
OUT.mkdir(parents=True, exist_ok=True)

K = SRC / "kenney"
O = SRC / "oga"


def pick(pattern):
    files = sorted(glob.glob(str(pattern), recursive=True))
    if not files:
        raise SystemExit(f"missing source: {pattern}")
    return files


def ffmpeg(src, dst, args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args[0], "-i", src, *args[1], str(dst)], check=True)


TRIM = "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse"
ONE = ([], ["-af", TRIM + ",loudnorm=I=-16:TP=-1.5", "-ac", "1", "-b:a", "96k"])


def loop(seconds=None, start=0, mono=False, fade=0.0):
    pre = ["-ss", str(start), "-t", str(seconds)] if seconds else []
    af = "loudnorm=I=-20:TP=-2"
    if fade:
        af += f",afade=t=in:d={fade},afade=t=out:st={seconds - fade}:d={fade}"
    return (pre, ["-af", af, "-ac", "1" if mono else "2", "-b:a", "112k"])


MUSIC = ([], ["-af", "loudnorm=I=-18:TP=-1.5", "-b:a", "128k"])

ONE_SHOTS = {
    "step_grass": pick(K / "impact-sounds/**/footstep_grass_*.ogg"),
    "step_snow": pick(K / "impact-sounds/**/footstep_snow_*.ogg"),
    "step_stone": pick(K / "impact-sounds/**/footstep_concrete_*.ogg"),
    "step_wood": pick(K / "impact-sounds/**/footstep_wood_*.ogg"),
    "land": pick(K / "impact-sounds/**/impactSoft_heavy_*.ogg"),
    "punch": pick(K / "impact-sounds/**/impactPunch_heavy_*.ogg") + pick(K / "impact-sounds/**/impactPunch_medium_*.ogg"),
    "clang": pick(K / "impact-sounds/**/impactMetal_heavy_*.ogg"),
    "plate": pick(K / "impact-sounds/**/impactPlate_medium_*.ogg"),
    "swing": pick(O / "rpg/**/swing*.wav"),
    "draw": pick(O / "rpg/**/sword-unsheathe*.wav"),
    "cloth": pick(O / "rpg/**/cloth*.wav") + pick(K / "rpg-audio/**/cloth*.ogg"),
    "splash": pick(O / "splash/**/splash_0[1-8].ogg"),
    "stroke": pick(O / "splash2/**/*.flac"),
    "bubble": pick(O / "splash/**/bubble_0*.ogg"),
    "grunt_m": pick(O / "voicem/**/*.flac"),
    "hurt_m": pick(O / "hits/**/hit*.ogg"),
    "die_m": pick(O / "hits/**/die1.ogg"),
    "grunt_f": pick(O / "voicef/**/Type 1/attack*.wav") + pick(O / "voicef/**/Type 1/jump*.wav"),
    "hurt_f": pick(O / "voicef/**/Type 1/damaged*.wav"),
    "goblin_grunt": pick(O / "creature/**/grunt_*.ogg"),
    "goblin_hurt": pick(O / "creature/**/hurt_*.ogg"),
    "goblin_die": pick(O / "creature/**/scream_*.ogg"),
    "golem_roar": pick(O / "creature/**/roar_*.ogg"),
    "wolf": pick(O / "creature/**/howl.ogg"),
    "ui_hover": pick(K / "interface-sounds/**/tick_00*.ogg")[:2],
    "ui_click": pick(K / "interface-sounds/**/click_00[1-3].ogg"),
    "ui_confirm": pick(K / "interface-sounds/**/confirmation_00[1-2].ogg"),
    "ui_back": pick(K / "interface-sounds/**/back_00[1-2].ogg"),
    "ui_open": pick(K / "interface-sounds/**/open_00[1-2].ogg"),
    "ui_switch": pick(K / "interface-sounds/**/switch_00[1-3].ogg"),
}

LOOPS = {
    "amb_birds": (pick(O / "birds2/*.ogg")[0], loop()),
    "amb_forest": (pick(O / "birds/**/Forest 1.wav")[0], loop()),
    "amb_crickets": (pick(O / "crickets/*.mp3")[0], loop()),
    "amb_fire": (pick(O / "fire/*.wav")[0], loop(mono=True)),
    "amb_river": (pick(O / "river/*.mp3")[0], loop(40, start=600, fade=0.0)),
    "amb_rain": (pick(O / "splash/**/loop_rain.ogg")[0], loop()),
    "amb_storm": (pick(O / "rain/*.ogg")[0], loop()),
    "amb_wind": (pick(O / "loops/**/noise_01.ogg")[0], loop()),
    "amb_water": (pick(O / "splash/**/loop_water_02.ogg")[0], loop(mono=True)),
}

MUSICS = {name: SRC / "music" / f"{name}.mp3" for name in ["Baguira", "Boy", "Sudo"]}

manifest = {}
for name, files in ONE_SHOTS.items():
    manifest[name] = []
    for i, f in enumerate(files[:6]):
        dst = OUT / f"{name}_{i}.mp3"
        ffmpeg(f, dst, ONE)
        manifest[name].append(dst.name)
for name, (f, args) in LOOPS.items():
    ffmpeg(f, OUT / f"{name}.mp3", args)
    manifest[name] = [f"{name}.mp3"]
for name, f in MUSICS.items():
    dst = OUT / f"music_{name.lower()}.mp3"
    ffmpeg(str(f), dst, MUSIC)
    manifest[f"music_{name.lower()}"] = [dst.name]

counts = {k: len(v) for k, v in manifest.items()}
print(counts)
total = sum(os.path.getsize(OUT / f) for v in manifest.values() for f in v)
print(f"{total / 1e6:.1f} MB")
