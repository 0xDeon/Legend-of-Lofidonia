#!/usr/bin/env bash
# Eve's outfit kit: MPFB base body on her skeleton (-> public/models/chars/eve_base.glb) + one piece per outfit slot
# (-> public/models/outfits/eve/)
# Usage: tools/build_eve_kit.sh [PACK_DIR] [DOWNLOADS]   (same inputs as build_eve.sh; needs the MPFB extension)
set -e
cd "$(dirname "$0")/.."
B="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
P="${1:?unzipped Female Locomotion Pack folder}"
D="${2:-$HOME/Downloads}"
O=public/models/outfits/eve
mkdir -p "$O"
"$B" -b -P tools/blender/build_eve.py -- unused.glb "$D/Eve By J.Gonzales.fbx" \
  "Idle=$P/idle.fbx" "Walk=$P/walking.fbx" "Run=$P/running.fbx" "Jump=$P/jump.fbx" \
  "Strafe_L=$P/left strafe.fbx" "Strafe_R=$P/right strafe.fbx" \
  "Strafe_Walk_L=$P/left strafe walk.fbx" "Strafe_Walk_R=$P/right strafe walk.fbx" \
  "Turn_L=$P/left turn.fbx" "Turn_R=$P/right turn.fbx" \
  "Walk_Alt=$D/Walk.fbx" "Run_Alt=$D/Running (2).fbx" "Sneak_Walk=$D/Sneak Walk.fbx" --kit "$O"
mv "$O/eve_base.glb" public/models/chars/eve_base.glb
sed -i 's#"base": "eve_base.glb"#"base": "/models/chars/eve_base.glb"#' "$O/outfit.json"
