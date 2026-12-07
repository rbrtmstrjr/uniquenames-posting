import type { PackReels } from "../types";

/** Unique Names reel wording (Name Reels, migration 026): the hook title, each name's line and the closing follow lines. */
export const UNIQUE_NAMES_REELS: PackReels = {
  hookTitle: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim();
    if (letter) return `Unique baby ${gender} names that start with ${letter.toUpperCase()}`;
    if (theme) return `Baby ${gender} names: ${theme}`;
    return `Unique baby ${gender} names`;
  },
  nameLine: (name) => `${name}.`,
  followLines: [
    "Follow for more baby names.",
    "Follow for more unique baby names.",
    "Follow us for a new set of names every day.",
    "Want more baby names? Follow us.",
    "Follow for more names you will not hear everywhere.",
    "Follow and save your favorite names.",
  ],
};
