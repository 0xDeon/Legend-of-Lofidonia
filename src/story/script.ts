import { storyPos } from '../world/worldMode';
/**
 * The story: the hunt for Dawnsplitter, the sword that can wound the demon lord Malvoryn.
 * Every step is one objective with a place on the map; the game walks through them in order.
 */

export type Line = { who: string; text: string };

export type Step =
  /** walk to a place */
  | { kind: 'goto'; goal: string; x: number; z: number; r?: number }
  /** talk to a character standing there (T); `joins` adds them to the party afterwards */
  | { kind: 'talk'; goal: string; npc: NpcId; x: number; z: number; lines: Line[]; joins?: 'rhea' | 'odo' }
  /** defeat every foe spawned there */
  | { kind: 'defeat'; goal: string; x: number; z: number; foes: FoeKind[]; label: string }
  /** pick up a piece of the sword lying there */
  | { kind: 'collect'; goal: string; x: number; z: number; item: string };

export type NpcId = 'hollis' | 'rhea' | 'odo';
export type FoeKind = 'ghoul' | 'brute' | 'vexra' | 'malvoryn';

export type StoryChapter = { id: string; title: string; blurb: string; steps: Step[] };

export const NPCS: Record<NpcId, { name: string; model: string; height: number }> = {
  hollis: { name: 'Hollis the Smith', model: 'chars/hollis', height: 1.85 },
  rhea: { name: 'Rhea Thornwood', model: 'chars/rhea', height: 1.75 },
  odo: { name: 'Brother Odo', model: 'chars/odo', height: 1.8 },
};

export const STORY: StoryChapter[] = [
  {
    id: 'broken-blade',
    title: 'The Broken Blade',
    blurb: 'Old Hollis the smith knows what really happened the night the princess fell.',
    steps: [
      {
        kind: 'talk', goal: 'Talk to Hollis the Smith in Frostfall Village', npc: 'hollis', x: -10, z: 9,
        lines: [
          { who: 'Hollis', text: 'You have the look of someone who heard the rumours. Sit. You are not wrong to be afraid.' },
          { who: 'Hollis', text: 'The thing that killed the princess was no Lofi and no Mossling. It was Malvoryn, the demon lord. He wore the face of her own guard.' },
          { who: 'Hollis', text: 'Steel will not cut him. Only Dawnsplitter can, and Dawnsplitter was broken in three and hidden when the old kingdom fell.' },
          { who: 'Hollis', text: 'The hilt went to the Whispering Greenwood. Start there. A ranger called Rhea has been tracking goblins in those woods; find her.' },
        ],
      },
    ],
  },
  {
    id: 'greenwood',
    title: 'Whispering Greenwood',
    blurb: 'The hilt of Dawnsplitter lies somewhere under the old trees, and goblins have found it first.',
    steps: [
      {
        kind: 'talk', goal: 'Find Rhea Thornwood in the Whispering Greenwood', npc: 'rhea', x: -292, z: -18, joins: 'rhea',
        lines: [
          { who: 'Rhea', text: 'Easy. You walk loud for a hunter. Hollis sent you? Then you are after the hilt too.' },
          { who: 'Rhea', text: 'Hexed goblins dug it up three nights ago. Their camp is west of here, past the fallen oaks.' },
          { who: 'Rhea', text: 'I saw the creature that killed the princess, you know. Its face slipped, just for a second. I am coming with you.' },
        ],
      },
      { kind: 'defeat', goal: 'Clear the goblin camp holding the hilt', x: -330, z: -44, foes: ['ghoul', 'ghoul', 'ghoul', 'brute'], label: 'Goblin camp' },
      { kind: 'collect', goal: 'Take the hilt of Dawnsplitter', x: -330, z: -44, item: 'Hilt of Dawnsplitter' },
    ],
  },
  {
    id: 'ember-flats',
    title: 'Ember Flats',
    blurb: 'The blade was buried under the ash plains, where a rust golem stands guard.',
    steps: [
      {
        kind: 'talk', goal: 'Find Brother Odo at the ember shrine in Ember Flats', npc: 'odo', x: 300, z: -6, joins: 'odo',
        lines: [
          { who: 'Odo', text: 'Peace, traveller. The shrine song says the blade sleeps beneath the guardian of rust.' },
          { who: 'Odo', text: 'The guardian has not moved in a hundred years. Last week, it woke. Something is calling the pieces home.' },
          { who: 'Odo', text: 'I will walk with you. A healer is no use to anyone sitting by a fire.' },
        ],
      },
      { kind: 'defeat', goal: 'Defeat the rust guardian', x: 330, z: 30, foes: ['brute', 'ghoul', 'ghoul'], label: 'Rust guardian' },
      { kind: 'collect', goal: 'Take the blade of Dawnsplitter', x: 330, z: 30, item: 'Blade of Dawnsplitter' },
    ],
  },
  {
    id: 'icelands',
    title: 'Frozen Icelands',
    blurb: 'Malvoryn’s lieutenant carries the last piece into the ice.',
    steps: [
      { kind: 'goto', goal: 'Cross into the Frozen Icelands', x: 27, z: -340, r: 25 },
      { kind: 'defeat', goal: 'Defeat Vexra, the demon lord’s lieutenant', x: 27, z: -368, foes: ['vexra', 'ghoul', 'ghoul'], label: 'Vexra' },
      { kind: 'collect', goal: 'Take the heart-stone of Dawnsplitter', x: 27, z: -368, item: 'Heart-stone of Dawnsplitter' },
    ],
  },
  {
    id: 'forge',
    title: 'The Forge',
    blurb: 'Three pieces, one fire. Hollis is waiting.',
    steps: [
      {
        kind: 'talk', goal: 'Bring the three pieces to Hollis in Frostfall Village', npc: 'hollis', x: -10, z: 9,
        lines: [
          { who: 'Hollis', text: 'All three. I never thought I would see them together again.' },
          { who: 'Hollis', text: 'Stand back from the forge. Dawnsplitter remembers every hand that ever held it.' },
          { who: 'Hollis', text: 'There. It is whole. Malvoryn hides in the Murkmire, where the water is black. End this.' },
        ],
      },
    ],
  },
  {
    id: 'unmasking',
    title: 'The Unmasking',
    blurb: 'Face the one who wore a friendly face.',
    steps: [
      { kind: 'goto', goal: 'Enter the Murkmire Swamp', x: -300, z: 400, r: 30 },
      { kind: 'defeat', goal: 'Defeat Malvoryn, the demon lord', x: -318, z: 432, foes: ['malvoryn', 'ghoul', 'ghoul'], label: 'Malvoryn' },
    ],
  },
];

/** Story characters kept out of the game for now: their scenes are skipped, not deleted. */
const HIDDEN_NPCS = new Set<NpcId>(['rhea', 'odo']);
const shown = (s: Step) => s.kind !== 'talk' || !HIDDEN_NPCS.has(s.npc);

/** Every step in order, with its chapter, for progress counting. */
export const STEPS = STORY.flatMap((c, ci) => c.steps.filter(shown).map((s, si) => ({ ...s, ...storyPos(s.x, s.z), chapter: ci, index: si })));
