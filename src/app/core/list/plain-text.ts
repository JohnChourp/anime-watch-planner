/**
 * AniList's text without its HTML (B1.2, decision Β1): a `<br>` starts a new line, a raw line break is only a space, the
 * other tags (`<i>`, `<b>`) go, and at most one empty line is kept in a row. The page binds it as text, never as HTML.
 */
export function plainText(html: string): string {
  const lines = html.replace(/\s+/g, ' ').replace(/ ?<br ?\/?> ?/gi, '\n');
  // A parsed document runs no script and loads no picture.
  const text = new DOMParser().parseFromString(lines, 'text/html').body.textContent ?? '';
  return text.replace(/\n{3,}/g, '\n\n').trim();
}
