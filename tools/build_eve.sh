#!/usr/bin/env bash
# Mixamo Eve + Female Locomotion Pack + separate clips -> public/models/chars/eve.glb
# Usage: tools/build_eve.sh [PACK_DIR] [DOWNLOADS]   (PACK_DIR: the unzipped Female Locomotion Pack)
set -e
cd "$(dirname "$0")/.."
B="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
P="${1:?unzipped Female Locomotion Pack folder}"
D="${2:-$HOME/Downloads}"
"$B" -b --factory-startup -P tools/blender/build_eve.py -- public/models/chars/eve.glb "$D/Eve By J.Gonzales.fbx" \
  "Idle=$P/idle.fbx" "Walk=$P/walking.fbx" "Run=$P/running.fbx" "Jump=$P/jump.fbx" \
  "Strafe_L=$P/left strafe.fbx" "Strafe_R=$P/right strafe.fbx" \
  "Strafe_Walk_L=$P/left strafe walk.fbx" "Strafe_Walk_R=$P/right strafe walk.fbx" \
  "Turn_L=$P/left turn.fbx" "Turn_R=$P/right turn.fbx" \
  "Walk_Alt=$D/Walk.fbx" "Run_Alt=$D/Running (2).fbx" "Sneak_Walk=$D/Sneak Walk.fbx"
