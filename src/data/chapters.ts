export type Chapter = { id: string; title: string; blurb: string; unlocked: boolean };

export const CHAPTERS: Chapter[] = [
  { id: 'fallen-princess', title: 'The Fallen Princess', blurb: 'The kingdom burns. Claim the first shard and escape the palace.', unlocked: true },
  { id: 'whispering-grove', title: 'Whispering Grove', blurb: 'Find the Mossling scout who saw the killer.', unlocked: false },
  { id: 'ash-dunes', title: 'The Ash Dunes', blurb: 'The Embertails stand accused. Prove them innocent, or not.', unlocked: false },
  { id: 'moon-cliffs', title: 'Moon Cliffs', blurb: 'The Glimmerhorns remember the night of the murder.', unlocked: false },
  { id: 'forgotten-forge', title: 'The Forgotten Forge', blurb: 'Who winds the Coglings, and why now?', unlocked: false },
  { id: 'unmasking', title: 'The Unmasking', blurb: 'Face the one who wore a friendly face.', unlocked: false },
];
