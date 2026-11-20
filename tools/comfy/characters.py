STYLE = (
    "full body character concept art, single character, standing in a relaxed A-pose, arms slightly away from body, "
    "front view, symmetrical, feet visible, Fortnite style, stylized realistic, detailed fur and materials, "
    "unreal engine 5 render, soft studio lighting, plain light grey background, centered"
)
NEGATIVE = (
    "cropped, cut off, multiple characters, text, watermark, logo, blurry, side view, back view, dynamic pose, "
    "action pose, scenery, background objects, weapon, extra limbs, deformed, low quality"
)

NEGATIVE_HERO = NEGATIVE.replace("weapon, ", "")

HEROES = {
    "frost": "heroic yeti warrior, thick white shaggy fur, pale blue face hands and feet, heavy-lidded eyes, blue knitted scarf, leather chest harness with silver buckles, a single ice crystal shoulder pauldron, fur-lined leather bracers, holding a frost-covered war hammer",
    "ember": "heroic yeti berserker, charcoal black fur with glowing orange lava cracks, curled ram horns, blackened iron chest plate, spiked iron pauldrons, chain belt, holding a huge molten double-bladed battle axe",
    "grove": "heroic yeti druid, mossy green fur with vines and leaves, carved wooden tribal mask, bark armor plates on chest and shoulders, cape of leaves, holding a gnarled wooden staff topped with a glowing green crystal",
    "storm": "agile heroic yeti rogue, silver grey fur, long braided mane, aviator goggles on forehead, studded light leather armor, glowing blue lightning tattoos on arms, twin curved daggers crackling with lightning",
    "shard": "mystic yeti mage, lavender fur, violet crystal growths on shoulders, glowing crystal shard embedded in chest, flowing purple robes with gold trim, hooded mantle, holding a tall crystal-tipped staff",
}

COMPANIONS = {
    "mossling": "small humanoid forest sprite, round moss-covered body, a single big leaf growing from the head, big dark eyes, bark-like hands, cute",
    "embertail": "humanoid fox-folk scout standing upright, orange-red fur, long fluffy tail with an ember glowing tip, pointed ears, leather scout armor, hooded cloak",
    "glimmerhorn": "tall humanoid deer-folk sage, pale lavender fur, glowing crystal antlers, long ears, flowing star-patterned robes",
    "cogling": "humanoid clockwork robot, brass and steel plating, exposed gears in the chest, round glowing eyes, chunky hands",
}
