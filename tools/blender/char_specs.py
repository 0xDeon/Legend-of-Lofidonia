"""Per-character settings for prep_char.py / rig_char.py.

src: glTF under assets/chars/<dir>/scene.gltf
height: metres (feet to top of head, without horns/hats where noted)
turn: extra Z rotation (degrees) so the character faces -Y (Blender front)
drop: substrings of mesh/object names to delete (pedestals, props held in hand)
faces: decimation target for the whole character
Landmarks (filled after probing, left side +x, metres): pelvis, hip, knee, ankle, shoulder_z, elbow, wrist, hand_tip, neck_top
"""

CHARS = {
    "frosty_yeti": {"dir": "frosty_yeti", "height": 1.9, "turn": 0, "drop": [], "faces": 150000, "rig": {'pelvis': (0, 0, 0.62), 'neck_top': 1.55, 'hip': (0.25, 0, 0.5), 'knee': (0.3, -0.02, 0.24), 'ankle': (0.3, 0.02, 0.08), 'shoulder': (0.5, 0, 1.28), 'elbow': (0.62, 0, 0.92), 'wrist': (0.66, -0.02, 0.6), 'hand_tip': (0.68, -0.04, 0.45), 'finger_scale': 1.6, 'foot_scale': 1.6}},
    "bulky_knight": {"dir": "bulky_knight", "height": 1.95, "turn": 0, "drop": ["Axe_LP"], "faces": 50000},
    "demon_hunter": {"dir": "demon_hunter", "height": 1.75, "turn": 0, "drop": ["Object_15"], "faces": 40000, "rig": {'pelvis': (0, 0, 0.95), 'neck_top': 1.52, 'hip': (0.08, 0, 0.88), 'knee': (0.06, -0.01, 0.47), 'ankle': (0.05, 0.01, 0.09), 'shoulder': (0.19, 0, 1.38), 'elbow': (0.38, 0, 1.15), 'wrist': (0.58, 0, 0.98), 'hand_tip': (0.65, 0, 0.93), 'finger_scale': 0.9, 'foot_scale': 0.9}},
    "draconic_sorceress": {"dir": "draconic_sorceress_character_rig", "height": 1.85, "turn": 0, "drop": ["Icosphere"], "faces": 50000, "rig": {'pelvis': (0, 0, 1.0), 'neck_top': 1.55, 'hip': (0.09, 0, 0.93), 'knee': (0.1, -0.03, 0.55), 'ankle': (0.08, 0.03, 0.14), 'shoulder': (0.2, 0, 1.36), 'elbow': (0.27, 0, 1.0), 'wrist': (0.28, 0, 0.68), 'hand_tip': (0.27, 0, 0.57), 'finger_scale': 1.0, 'foot_scale': 1.0}},
    "goblin": {"dir": "goblin", "height": 1.6, "turn": 0, "drop": ["Icosphere"], "faces": 40000, "rig": {'pelvis': (0, 0, 0.72), 'neck_top': 1.36, 'hip': (0.13, 0, 0.66), 'knee': (0.15, -0.01, 0.35), 'ankle': (0.16, 0.01, 0.08), 'shoulder': (0.22, 0, 1.27), 'elbow': (0.27, 0, 0.98), 'wrist': (0.29, 0, 0.74), 'hand_tip': (0.28, 0, 0.62), 'finger_scale': 1.0, 'foot_scale': 1.0}},
    "paladin": {"dir": "stylized_paladin_-_character_design", "height": 1.7, "turn": 0, "drop": ["Circle.003_"], "faces": 50000, "rig": {'pelvis': (0, 0, 0.55), 'neck_top': 1.22, 'hip': (0.14, 0, 0.47), 'knee': (0.15, -0.01, 0.26), 'ankle': (0.16, 0.01, 0.07), 'shoulder': (0.38, 0, 0.95), 'elbow': (0.64, 0, 0.95), 'wrist': (0.88, 0, 0.93), 'hand_tip': (1.1, 0, 0.86), 'finger_scale': 1.5, 'foot_scale': 1.1}},
    "witch": {"dir": "witch_apprentice", "height": 1.7, "turn": 0, "drop": ["Broom", "ground", "T_LP", "Diamond_L"], "faces": 40000},
}
