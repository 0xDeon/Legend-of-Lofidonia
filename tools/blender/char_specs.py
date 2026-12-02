"""Per-character settings for prep_char.py / rig_char.py.

src: glTF under assets/chars/<dir>/scene.gltf
height: metres (feet to top of head, without horns/hats where noted)
turn: extra Z rotation (degrees) so the character faces -Y (Blender front)
drop: substrings of mesh/object names to delete (pedestals, props held in hand)
faces: decimation target for the whole character
Landmarks (filled after probing, left side +x, metres): pelvis, hip, knee, ankle, shoulder_z, elbow, wrist, hand_tip, neck_top
"""

CHARS = {
    "kelvin": {"dir": "kelvin__deadlock_hero_model", "height": 1.85, "turn": 0, "drop": ["Icosphere"], "faces": 60000,
               "drop_bones": ["weapon_bone", "muzzle", "barrel", "lock_", "rack_", "front_grip", "dangly", "back_strap"],
               "straighten": {"pelvis": "pelvis_80", "spine": ["spine_0_63", "spine_1_61", "spine_2_60", "spine_3_59", "neck_0_1", "head_0"],
                              "chest": "spine_3_59", "shoulders": ["arm_upper_L_19", "arm_upper_R_48"],
                              "legs": [["leg_upper_L_69", "leg_lower_L_66"], ["leg_upper_R_75", "leg_lower_R_72"]],
                              "feet": [["ankle_L_65", "ball_L_64"], ["ankle_R_71", "ball_R_70"]], "foot_pitch": 20,
                              "report": ["pelvis_80", "neck_0_1", "head_0", "arm_upper_L_19", "arm_lower_L_18", "hand_L_17", "arm_upper_R_48", "arm_lower_R_47", "hand_R_46", "leg_upper_L_69", "leg_lower_L_66", "ankle_L_65", "ball_L_64",
                                         "leg_upper_R_75", "leg_lower_R_72", "ankle_R_71", "ball_R_70"]},
               "tpose": {"upper_L": "arm_upper_L_19", "lower_L": "arm_lower_L_18", "hand_L": "hand_L_17",
                         "upper_R": "arm_upper_R_48", "lower_R": "arm_lower_R_47", "hand_R": "hand_R_46"},
               # joints from Kelvin's own skeleton after prep (prep_char prints them as JOINT lines)
               "rig": {"pelvis": (0, -0.209, 0.945), "neck_top": 1.61, "hip": (0.15, -0.209, 0.96), "knee": (0.2, -0.209, 0.56),
                       "ankle": (0.257, -0.209, 0.143),
                       "hip_l": (0.165, -0.209, 0.964), "knee_l": (0.217, -0.209, 0.563), "ankle_l": (0.271, -0.209, 0.146),
                       "hip_r": (-0.137, -0.209, 0.957), "knee_r": (-0.189, -0.209, 0.556), "ankle_r": (-0.243, -0.209, 0.139),
                       "shoulder": (0.24, -0.161, 1.46), "elbow": (0.55, -0.161, 1.433), "wrist": (0.823, -0.161, 1.411),
                       "hand_tip": (0.98, -0.161, 1.4),
                       "shoulder_r": (-0.238, -0.161, 1.501), "elbow_r": (-0.548, -0.161, 1.476), "wrist_r": (-0.822, -0.161, 1.454),
                       "hand_tip_r": (-0.98, -0.161, 1.44), "skirt": (0.62, 0.95), "rigid": {"backpack": "spine_03"}, "arm_band_y": 0.32, "arm_band_z": 0.3,
                       "finger_scale": 1.2, "foot_scale": 1.2}},
    "yeti_warrior": {"dir": None, "height": 2.0, "turn": 0, "drop": [], "faces": 20000, "rig": {"pelvis": (0, 0.02, 0.78), "neck_top": 1.6, "hip": (0.19, 0, 0.72), "knee": (0.2, -0.01, 0.36), "ankle": (0.2, 0.03, 0.09), "shoulder": (0.42, 0.04, 1.38), "elbow": (0.72, 0.02, 1.05), "wrist": (0.84, -0.03, 0.72), "hand_tip": (0.88, -0.06, 0.58), "skirt": (0.3, 1.05), "finger_scale": 1.45, "foot_scale": 1.45}},
    "frosty_yeti": {"dir": "frosty_yeti", "height": 1.9, "turn": 0, "drop": [], "faces": 150000, "rig": {"rigid_islands": False, "limit_influences": False, 'pelvis': (0, 0, 0.62), 'neck_top': 1.55, 'hip': (0.25, 0, 0.5), 'knee': (0.3, -0.02, 0.24), 'ankle': (0.3, 0.02, 0.08), 'shoulder': (0.5, 0, 1.28), 'elbow': (0.62, 0, 0.92), 'wrist': (0.66, -0.02, 0.6), 'hand_tip': (0.68, -0.04, 0.45), 'finger_scale': 1.6, 'foot_scale': 1.6}},
    "bulky_knight": {"dir": "bulky_knight", "height": 1.95, "turn": 0, "drop": ["Axe_LP"], "faces": 50000, "rig": {'hip_l': (0.171, 0.104, 0.92), 'hip_r': (-0.162, 0.084, 0.92), 'knee_l': (0.203, 0.095, 0.5), 'knee_r': (-0.239, 0.086, 0.5), 'ankle_l': (0.286, 0.121, 0.1), 'ankle_r': (-0.306, 0.12, 0.1), "pelvis": (0, 0.12, 1.0), "neck_top": 1.62, "hip": (0.16, 0.1, 0.92), "knee": (0.22, 0.08, 0.5), "ankle": (0.28, 0.1, 0.1), "shoulder": (0.36, 0.12, 1.45), "elbow": (0.45, 0.15, 1.08), "wrist": (0.45, 0.12, 0.82), "hand_tip": (0.42, 0.12, 0.68), "elbow_l": (0.44, 0.12, 1.18), "wrist_l": (0.46, -0.18, 1.24), "hand_tip_l": (0.46, -0.33, 1.25), "skirt": (0.55, 1.02), "back_cloth": (0.25, 1.7, 0.26), "rigid_islands": False, "a_hip_block": True, "bake_stretch_limit": 2.5, "finger_scale": 1.3, "foot_scale": 1.3}},
    "demon_hunter": {"dir": "demon_hunter", "height": 1.75, "turn": 0, "drop": ["Object_15"], "faces": 40000, "rig": {"rigid_islands": False, "voxels": [0.012, 0.016, 0.02], 'pelvis': (0, 0, 0.95), 'neck_top': 1.52, 'hip': (0.08, 0, 0.88), 'knee': (0.06, -0.01, 0.47), 'ankle': (0.05, 0.01, 0.09), 'shoulder': (0.19, 0, 1.38), 'elbow': (0.38, 0, 1.15), 'wrist': (0.58, 0, 0.98), 'hand_tip': (0.65, 0, 0.93), 'finger_scale': 0.9, 'foot_scale': 0.9}},
    "draconic_sorceress": {"dir": "draconic_sorceress_character_rig", "height": 1.85, "turn": 0, "drop": ["Icosphere"], "faces": 50000, "rig": {'hip_l': (0.126, -0.207, 0.93), 'hip_r': (-0.135, -0.206, 0.93), 'knee_l': (0.078, -0.287, 0.55), 'knee_r': (-0.083, -0.369, 0.55), 'elbow_l': (0.242, -0.269, 1.0), 'elbow_r': (-0.236, -0.236, 1.0), 'wrist_l': (0.25, -0.243, 0.68), 'wrist_r': (-0.266, -0.18, 0.68), "rigid_islands": False, "rigid_boxes": [((-0.2, -0.02, 0.35), (0.2, 0.9, 0.95), "pelvis"), ((-0.3, 0.12, 0.0), (0.3, 0.9, 0.35), "pelvis")], "skirt": (0.5, 1.02), "skirt_width": 4.0, "a_hip_block": True, "bake_stretch_limit": 2.5, 'pelvis': (0, -0.22, 1.0), 'neck_top': 1.55, 'hip': (0.09, -0.21, 0.93), 'knee': (0.1, -0.29, 0.55), 'ankle': (0.08, -0.12, 0.14), 'shoulder': (0.2, -0.3, 1.36), 'elbow': (0.27, -0.26, 1.0), 'wrist': (0.28, -0.24, 0.68), 'hand_tip': (0.27, -0.24, 0.57), 'finger_scale': 1.0, 'foot_scale': 1.0}},
    "goblin": {"dir": "goblin", "height": 1.6, "turn": 0, "drop": ["Icosphere", "Object_103"], "faces": 40000, "rig": {"voxels": [0.011, 0.014, 0.018], "rigid_islands": False, "geo_limbs": True, 'elbow_l': (0.25, 0.15, 0.98), 'wrist_l': (0.26, 0.13, 0.74), 'hand_tip_l': (0.25, 0.08, 0.6), 'elbow_r': (-0.26, 0.05, 0.98), 'wrist_r': (-0.27, 0.0, 0.74), 'hand_tip_r': (-0.25, -0.02, 0.6), 'hip_l': (0.13, 0.03, 0.66), 'hip_r': (-0.09, -0.02, 0.66), 'knee_l': (0.13, 0.1, 0.36), 'knee_r': (-0.062, 0.012, 0.35), 'ankle_l': (0.135, 0.13, 0.11), 'ankle_r': (-0.058, 0.0, 0.1), 'pelvis': (0, 0, 0.72), 'neck_top': 1.36, 'hip': (0.13, 0, 0.66), 'knee': (0.15, -0.01, 0.35), 'ankle': (0.16, 0.01, 0.08), 'shoulder': (0.22, 0, 1.27), 'elbow': (0.27, 0, 0.98), 'wrist': (0.29, 0, 0.74), 'hand_tip': (0.28, 0, 0.62), 'finger_scale': 1.0, 'foot_scale': 1.0}},
    "paladin": {"dir": "stylized_paladin_-_character_design", "height": 1.7, "turn": 0, "drop": ["Circle.003_"], "faces": 50000, "rig": {'pelvis': (0, 0, 0.55), 'neck_top': 1.22, 'hip': (0.14, 0, 0.47), 'knee': (0.15, -0.01, 0.26), 'ankle': (0.16, 0.01, 0.07), 'shoulder': (0.38, 0, 0.95), 'elbow': (0.64, 0, 0.95), 'wrist': (0.88, 0, 0.93), 'hand_tip': (1.1, 0, 0.86), 'back_cloth': (0.4, 1.3, 0.18), 'finger_scale': 1.5, 'foot_scale': 1.1}},
    "witch": {"dir": "witch_apprentice", "height": 1.7, "turn": 0, "drop": ["Broom", "ground", "T_LP", "Diamond_L", "Dress_L", "Cape_"], "faces": 40000, "drop_materials": ["Broom"], "opaque": True, "witch_rig_flags": True, "alpha_clip": ["hair", "lash", "cloth"], "rig": {"rigid_islands": False, "a_hip_block": True, "pelvis": (0, 0, 0.72), "neck_top": 1.32, "hip": (0.09, 0, 0.66), "knee": (0.1, 0, 0.38), "ankle": (0.12, 0.01, 0.12), "shoulder": (0.13, 0, 1.17), "elbow": (0.24, 0, 0.96), "wrist": (0.27, 0, 0.8), "hand_tip": (0.28, -0.01, 0.72), "skirt": (0.42, 0.9), "finger_scale": 0.9, "foot_scale": 0.9}},
}
