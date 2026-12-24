/** Finds the links in a comment. They are drawn as elements, never as HTML. */
import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ linkify: true });

export interface Piece {
  text: string;
  href?: string;
}

export function pieces(text: string): Piece[] {
  const found: Piece[] = [];
  let end = 0;
  for (const { index, lastIndex, url, text: shown } of markdown.linkify.match(text) ?? []) {
    // A comment can come from anyone with the invite.
    if (!/^(https?|mailto):/i.test(url) || !markdown.validateLink(url)) continue;
    if (index > end) found.push({ text: text.slice(end, index) });
    found.push({ text: shown, href: url });
    end = lastIndex;
  }
  if (end < text.length) found.push({ text: text.slice(end) });
  return found;
}
