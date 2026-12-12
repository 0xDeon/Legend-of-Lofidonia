#!/usr/bin/env bash
# MakeHuman (CC0) outfit pieces on both base bodies: each asset fitted on the MPFB human (mpfb_asset.py), then made
# into slot pieces for eve_base (female) and exo_base (male) -> public/models/outfits/mh/<body>/<asset>/
# Usage: tools/build_mh_outfits.sh [ASSET ...]   (default: every asset below)
set -e
cd "$(dirname "$0")/.."
R=$(pwd -W 2>/dev/null || pwd)
BLENDER="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
DL=$(cd "${MH_DL:-../_dl/mh_all}" 2>/dev/null && (pwd -W 2>/dev/null || pwd) || echo "${MH_DL:-../_dl/mh_all}")
TMP=${MH_TMP:-$DL/baked}
# asset  name  sexes  fit_outfit options (men get men's clothes, women women's)
ASSETS=(
  "male_casualsuit01   denim    male        --garment auto"
  "male_casualsuit05   parka    male        --garment auto --slots torso"
  "male_elegantsuit01  suit     male        --garment auto"
  "male_worksuit01     overalls male        --garment auto"
  "shoes04             oxfords  male        --garment feet"
  "shoes03             boots    male,female --garment feet"
  "female_casualsuit01 jeans    female      --garment auto"
  "female_casualsuit02 shorts   female      --garment auto"
  "female_sportsuit01  sport    female      --garment auto"
  "female_elegantsuit01 office  female      --garment auto"
  "shoes05             sneakers female      --garment feet"
)
# sex  base body  how mpfb_asset.py poses the human (as the body was built)
BODIES=("female eve_base target" "male exo_base own")

want=" $* "
python tools/fetch_mh_assets.py "$DL" $(for a in "${ASSETS[@]}"; do echo "clothes/${a%% *}"; done) > /dev/null
python tools/mh_retex.py "$DL/clothes" > /dev/null
mkdir -p "$TMP"
for a in "${ASSETS[@]}"; do
  read -r asset name sexes opts <<< "$a"
  [ $# -gt 0 ] && [[ "$want" != *" $asset "* ]] && continue
  for b in "${BODIES[@]}"; do
    read -r sex base joints <<< "$b"
    [[ ",$sexes," == *",$sex,"* ]] || continue
    baked="$TMP/${asset}_$sex.glb"
    "$BLENDER" -b --factory-startup -P tools/blender/mpfb_asset.py -- "$R/public/models/chars/$base.glb" "$sex" \
      "$DL/clothes/$asset/$asset.mhclo" "$baked" Clothes "$joints" > "$TMP/${asset}_$sex.log" 2>&1
    grep "BODY OFFSET" "$TMP/${asset}_$sex.log"
    # shellcheck disable=SC2086
    "$BLENDER" -b --factory-startup -P tools/fit_outfit.py -- "$baked" "$R/public/models/chars/$base.glb" \
      "$R/public/models/outfits/mh/$sex/$name" "mh_${name}_${sex:0:1}" --no-align $opts > "$TMP/fit_${name}_$sex.log" 2>&1
    echo "$name $sex: $(grep -E '^(AUTO|PIECE|WARN)' "$TMP/fit_${name}_$sex.log" | tr '\n' ' ')"
  done
done
