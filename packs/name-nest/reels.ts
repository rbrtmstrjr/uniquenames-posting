import type { PackReels } from "../types";

/** "calm sky." -> "calm sky": the meaning as a phrase after "It means". Case is left as given. */
const phrase = (meaning: string) => meaning.replace(/\s+/g, " ").trim().replace(/[.!\s]+$/, "");

/** Name Nest reel wording (Name Reels, migration 026): the hook title, each name's line and the closing follow lines. */
export const NAME_NEST_REELS: PackReels = {
  hookTitle: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim();
    if (letter) return `Baby ${gender} names that start with ${letter.toUpperCase()}`;
    if (theme) return `Baby ${gender} names: ${theme}`;
    return `Baby ${gender} names parents love`;
  },
  nameLine: (name, meaning) => `${name}. It means ${phrase(meaning)}.`,
  followLines: [
    "Follow Name Nest for more baby names.",
    "Follow for more baby names and parenting tips.",
    "Want more baby names? Follow Name Nest.",
    "Follow along for a new set of names every day.",
    "Follow and save your favorite names.",
    "Follow Name Nest for names and parenting ideas.",
  ],
};
