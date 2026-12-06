#!/usr/bin/env bash
# Retarget the Mixamo climbing clips (downloaded by tools/mixamo_climb.js) into public/models/anim/climb.glb
set -e
cd "$(dirname "$0")/.."
B="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
D="${1:-$HOME/Downloads}"
"$B" -b --factory-startup -P tools/blender/retarget_mixamo.py -- public/models/anim/climb.glb \
  "Climb_Up=$D/mixamo_Climbing_Up_Wall.fbx" "Climb_Hang=$D/mixamo_Hanging_Idle.fbx"
