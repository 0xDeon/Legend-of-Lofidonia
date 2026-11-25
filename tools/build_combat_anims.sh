#!/usr/bin/env bash
# Retarget the Mixamo weapon and action packs into public/models/anim/combat.glb
set -e
cd "$(dirname "$0")/.."
B="/c/Program Files/Blender Foundation/Blender 5.1/blender.exe"
S="assets/mixamo/v2/Pro Sword and Shield Pack"
G="assets/mixamo/v2/Great Sword Pack"
A="assets/mixamo/v2/Pro Melee Axe Pack"
V="assets/mixamo/v2/Action Adventure Pack"
M="assets/mixamo/v2"
"$B" -b --factory-startup -P tools/blender/retarget_mixamo.py -- public/models/anim/combat.glb \
  "Sword_Slash1=$S/sword and shield slash.fbx" "Sword_Slash2=$S/sword and shield slash (2).fbx" \
  "Sword_Slash3=$S/sword and shield slash (3).fbx" "Sword_Slash4=$S/sword and shield slash (4).fbx" \
  "Sword_Slash5=$S/sword and shield slash (5).fbx" "Sword_Strike1=$S/sword and shield attack.fbx" \
  "Sword_Strike2=$S/sword and shield attack (2).fbx" "Sword_Strike3=$S/sword and shield attack (3).fbx" \
  "Sword_Strike4=$S/sword and shield attack (4).fbx" "Sword_Kick=$S/sword and shield kick.fbx" \
  "Sword_BlockIdle=$S/sword and shield block idle.fbx" "Sword_BlockHit=$S/sword and shield block.fbx" \
  "Sword_Impact=$S/sword and shield impact.fbx" "Sword_Jump=$S/sword and shield jump.fbx" \
  "Great_Slash1=$G/great sword slash.fbx" "Great_Slash2=$G/great sword slash (2).fbx" \
  "Great_Slash3=$G/great sword slash (3).fbx" "Great_Slash4=$G/great sword slash (4).fbx" \
  "Great_Slash5=$G/great sword slash (5).fbx" "Great_Spin=$G/great sword high spin attack.fbx" \
  "Great_JumpAttack=$G/great sword jump attack.fbx" "Great_SlideAttack=$G/great sword slide attack.fbx" \
  "Great_Kick=$G/great sword kick.fbx" "Great_BlockIdle=$G/great sword blocking.fbx" \
  "Great_BlockHit=$G/great sword blocking (2).fbx" "Great_Impact=$G/great sword impact.fbx" \
  "Axe_Horizontal=$A/standing melee attack horizontal.fbx" "Axe_Downward=$A/standing melee attack downward.fbx" \
  "Axe_Backhand=$A/standing melee attack backhand.fbx" "Axe_Spin=$A/standing melee attack 360 high.fbx" \
  "Axe_SpinLow=$A/standing melee attack 360 low.fbx" "Axe_Combo1=$A/standing melee combo attack ver. 1.fbx" \
  "Axe_Combo2=$A/standing melee combo attack ver. 2.fbx" "Axe_Kick=$A/standing melee attack kick ver. 1.fbx" \
  "Axe_RunJumpAttack=$A/standing melee run jump attack.fbx" "Axe_BlockIdle=$A/standing block idle.fbx" \
  "Axe_BlockHit=$A/standing block react large.fbx" \
  "Move_RunRoll=$M/Running Dive Roll.fbx" "Move_DiveRoll=$M/Dive Roll.fbx" "Move_FallRoll=$V/falling to roll.fbx" \
  "Move_HardLand=$V/hard landing.fbx" "Move_RunStop=$V/run to stop.fbx" "Move_JumpUp=$V/jumping up.fbx" \
  "Move_RunJump2=$M/Running Jump.fbx" "Move_StandJump=$M/Standing Jump.fbx"
