import { STORY, STEPS } from '../story/script';

export type Chapter = { id: string; title: string; blurb: string; unlocked: boolean };

/** Chapters reached so far, from the saved story progress. */
function reached(): number {
  try {
    const n = Number(localStorage.getItem('lophidonia.story') ?? 0);
    return n >= STEPS.length ? STORY.length : (STEPS[Math.max(0, Math.floor(n))]?.chapter ?? 0) + 1;
  } catch {
    return 1;
  }
}

/** The story's chapters, unlocked as the hunt for Dawnsplitter goes on. */
export const CHAPTERS: Chapter[] = STORY.map((c, i) => ({
  id: c.id,
  title: c.title,
  blurb: c.blurb,
  get unlocked() {
    return i < reached();
  },
}));
