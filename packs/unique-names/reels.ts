import type { PackReels } from "../types";

/** Unique Names reel wording (Name Reels, migration 026): the reel title, the hook's two lines, each name's spoken line and
 * the closing slide's two lines (the big and small lines follow the owner's reference, 2026-12-07). */
export const UNIQUE_NAMES_REELS: PackReels = {
  hookTitle: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim();
    if (letter) return `Unique baby ${gender} names that start with ${letter.toUpperCase()}`;
    if (theme) return `Baby ${gender} names: ${theme}`;
    return `Unique baby ${gender} names`;
  },
  hookLines: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim().replace(/\s+names$/i, "");
    if (letter) return { main: `'${letter.toUpperCase()}' Names`, second: `for your baby ${gender}` };
    if (theme) return { main: theme, second: `names for your baby ${gender}` };
    return { main: "Unique", second: `names for your baby ${gender}` };
  },
  nameLine: (name) => `${name}.`,
  follows: [
    { main: "Want more baby names?", second: "Please follow us." },
    { main: "Found a favorite?", second: "Follow for more baby names." },
    { main: "Love these names?", second: "Follow us for more." },
    { main: "Which one is your favorite?", second: "Follow for more baby names." },
    { main: "Save your favorite name", second: "and follow for more." },
    { main: "More names are coming", second: "Follow so you don't miss them." },
  ],
};
