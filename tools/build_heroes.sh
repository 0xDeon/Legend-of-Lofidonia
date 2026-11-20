#!/usr/bin/env bash
# Concept PNGs -> game-ready hero GLBs. Needs ComfyUI running on 127.0.0.1:8188.
# Usage: tools/build_heroes.sh [family-n ...]   (default: all 15)
set -u
cd "$(dirname "$0")/.."
ROOT=$(pwd -W 2>/dev/null || pwd)
BLENDER="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
mkdir -p assets/heroes assets/work/heroes public/models

ids=("$@")
if [ ${#ids[@]} -eq 0 ]; then
  for fam in frost ember grove storm shard; do for n in 1 2 3; do ids+=("$fam-$n"); done; done
fi

for id in "${ids[@]}"; do
  fam=${id%-*}; n=${id#*-}
  src=$(ls assets/concepts/${fam}_sd15_*.png | sort | sed -n "${n}p")
  cut="assets/heroes/${id}.png"
  raw="assets/work/heroes/${id}_raw.glb"
  out="public/models/${id}.glb"
  echo "== $id from $src"
  [ -f "$cut" ] || py -3.12 tools/comfy/cutout.py "$src" "$cut" || { echo "FAIL cutout $id"; continue; }
  [ -f "$raw" ] || (cd tools/comfy && python mesh.py "../../$cut" "../../$raw" --octree 256) || { echo "FAIL mesh $id"; continue; }
  "$BLENDER" -b --factory-startup -P tools/blender/finish_model.py -- \
    "$ROOT/$raw" "$ROOT/$cut" "$ROOT/$out" --height 1.95 --tris 60000 > "assets/work/heroes/${id}_blender.log" 2>&1 \
    && grep FINISHED "assets/work/heroes/${id}_blender.log" || { echo "FAIL finish $id"; tail -5 "assets/work/heroes/${id}_blender.log"; continue; }
  echo "DONE $id"
done
echo ALL_DONE
