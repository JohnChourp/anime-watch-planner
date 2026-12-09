import { matchesWords, searchText, searchWords, titleSearchText } from './list-search';

describe('list search (B1.4)', () => {
  const find = (typed: string, english: string | null, romaji: string | null) =>
    matchesWords(titleSearchText({ english, romaji }), searchWords(typed));

  it('ignores case, accents and punctuation, and drops apostrophes', () => {
    expect(searchText('Re:ZERO, Pokémon  ')).toBe('re zero pokemon');
    expect(searchText("JoJo's Bizarre Adventure")).toBe('jojos bizarre adventure');
    expect(searchText('HUNTER×HUNTER (2011)')).toBe('hunter hunter 2011');
    expect(searchWords('  !?  ')).toEqual([]);
  });

  it('finds part of a word, unlike AniList, which needs whole words', () => {
    expect(find('fri', 'Frieren: Beyond Journey’s End', 'Sousou no Frieren')).toBe(true);
    expect(find('FRIE', null, 'Sousou no Frieren')).toBe(true);
  });

  it('looks in both titles, and needs every word, in any order', () => {
    expect(find('sousou', 'Frieren: Beyond Journey’s End', 'Sousou no Frieren')).toBe(true);
    expect(find('zero re', 'Re:ZERO -Starting Life in Another World-', 'Re:Zero kara Hajimeru Isekai Seikatsu')).toBe(
      true,
    );
    expect(find('frieren zero', 'Frieren: Beyond Journey’s End', 'Sousou no Frieren')).toBe(false);
    expect(find('pokemon', 'Pokémon', null)).toBe(true);
    expect(find('jojos', "JoJo's Bizarre Adventure", 'JoJo no Kimyou na Bouken')).toBe(true);
  });
});
