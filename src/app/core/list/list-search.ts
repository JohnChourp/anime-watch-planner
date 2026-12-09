/**
 * Search in the user's own list (B1.4): on the device only, never an AniList call. A title matches when every word
 * typed is part of its English or romaji title, in any order, whatever the case, accents or punctuation: "fri" finds
 * "Sousou no Frieren" and "re zero" finds "Re:ZERO kara Hajimeru Isekai Seikatsu" (decision 1α, 2026-12-09: these
 * two titles only, the ones already on the device).
 */

/** "Re:ZERO, Pokémon, JoJo's" → "re zero pokemon jojos": lower case, no accents, apostrophes dropped. */
export function searchText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’ʼ`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The words typed, ready to match; none for an empty text or one of punctuation only. */
export function searchWords(text: string): string[] {
  const words = searchText(text);
  return words ? words.split(' ') : [];
}

/** The text a list entry is found by: its English and romaji titles, ready to match. */
export function titleSearchText(title: { english: string | null; romaji: string | null }): string {
  return searchText(`${title.english ?? ''} ${title.romaji ?? ''}`);
}

/** True when every word is part of the text, in any order. */
export function matchesWords(text: string, words: readonly string[]): boolean {
  return words.every((word) => text.includes(word));
}
