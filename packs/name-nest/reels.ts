import type { PackReels } from "../types";

/** Name Nest reel wording (Name Reels, migration 026): the reel title, the hook's two lines, each name's spoken line and the
 * closing slide's two lines. */
export const NAME_NEST_REELS: PackReels = {
  hookTitle: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim();
    if (letter) return `Baby ${gender} names that start with ${letter.toUpperCase()}`;
    if (theme) return `Baby ${gender} names: ${theme}`;
    return `Baby ${gender} names parents love`;
  },
  hookLines: ({ gender, letter, nameTheme }) => {
    const theme = nameTheme?.replace(/\s+/g, " ").trim().replace(/\s+names$/i, "");
    if (letter) return { main: `'${letter.toUpperCase()}' Names`, second: `for your baby ${gender}` };
    if (theme) return { main: theme, second: `names for your baby ${gender}` };
    return { main: `Baby ${gender === "girl" ? "Girl" : "Boy"} Names`, second: "parents love" };
  },
  nameLine: (name) => `${name}.`,
  follows: [
    { main: "Want more baby names?", second: "Follow Name Nest." },
    { main: "Found a favorite?", second: "Follow Name Nest for more." },
    { main: "Love these names?", second: "Follow for more names and tips." },
    { main: "Which one is your favorite?", second: "Follow Name Nest for more." },
    { main: "Save your favorite name", second: "and follow Name Nest." },
    { main: "More names are coming", second: "Follow along so you don't miss them." },
  ],
};
