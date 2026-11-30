#!/usr/bin/env bash
# Re-rig every hero and refresh the game models. Usage: bash tools/rebuild_heroes.sh [ids...]
set -e
B="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
cd "$(dirname "$0")/.."
ids=${@:-"kelvin frosty_yeti goblin paladin bulky_knight draconic_sorceress yeti_warrior"}
for c in $ids; do
  echo "== $c"
  "$B" -b --factory-startup -P tools/blender/rig_char.py -- "$c" "assets/chars/rigged/$c.glb" --blend "$PWD/assets/chars/blend/$c.blend" 2>&1 | grep -E "HEAL|RIGGED|Error|Traceback" || true
  extra=""
  [ "$c" = frosty_yeti ] && extra="keepalpha"
  # Draco fails to decode the goblin mesh in the browser
  [ "$c" = goblin ] && extra="nodraco"
  "$B" -b --factory-startup -P tools/blender/shrink_glb.py -- "assets/chars/rigged/$c.glb" "public/models/chars/$c.glb" 2048 $extra 2>&1 | grep -E "SHRUNK|Error" || true
done
