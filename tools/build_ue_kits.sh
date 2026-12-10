#!/usr/bin/env bash
# Outfit kits for the story cast: Universal Base Character bodies (-> public/models/chars/ubc_<body>_base.glb) and every
# hero's clothes and gear as slot pieces (-> public/models/outfits/ubc/)
# Usage: tools/build_ue_kits.sh [HERO ...]   (default: the whole cast in tools/blender/cast_specs.py)
set -e
cd "$(dirname "$0")/.."
R=$(pwd -W 2>/dev/null || pwd)
"/c/Program Files/Blender Foundation/Blender 5.1/blender.exe" -b --factory-startup -P tools/blender/ue_kit.py -- \
  "$R/public/models/outfits/ubc" "$R/public/models/chars" "$@"
