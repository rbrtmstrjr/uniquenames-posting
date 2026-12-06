import type { PackReels } from "../types";

/** "calm sky." -> "calm sky": the meaning as a phrase after "It means". Case is left as given. */
const phrase = (meaning: string) => meaning.replace(/\s+/g, " ").trim().replace(/[.!\s]+$/, "");

/** Unique Names reel wording (Name Reels, migration 026): the hook title, each name's line and the closing follow lines. */
export const UNIQUE_NAMES_REELS: PackReels = {
  hookTitle: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim();
    if (letter) return `Unique baby ${gender} names that start with ${letter.toUpperCase()}`;
    if (theme) return `Baby ${gender} names: ${theme}`;
    return `Unique baby ${gender} names`;
  },
  nameLine: (name, meaning) => `${name}. It means ${phrase(meaning)}.`,
  followLines: [
    "Follow for more baby names.",
    "Follow for more unique baby names.",
    "Follow us for a new set of names every day.",
    "Want more baby names? Follow us.",
    "Follow for more names you will not hear everywhere.",
    "Follow and save your favorite names.",
  ],
};
