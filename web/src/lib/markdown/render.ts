/** Turns the Markdown of a note into HTML that is safe to show. */
import MarkdownIt from 'markdown-it';

const TASK = /^\[([ xX])\](?=\s|$)/;

// `html: false` escapes any HTML in the text. markdown-it also refuses links
// such as `javascript:`, so what comes out only contains tags made here.
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
// A picture would make everyone who opens the board contact its server.
// Indented text is far more often a layout choice than code.
markdown.disable(['image', 'code']);

const openLink = markdown.renderer.rules.link_open;
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index]!;
  token.attrSet('target', '_blank');
  token.attrSet('rel', 'noopener noreferrer');
  // Lets the click through to the link instead of moving the note.
  token.attrSet('data-interactive', '');
  return openLink?.(tokens, index, options, env, self) ?? self.renderToken(tokens, index, options);
};

markdown.renderer.rules.task = (tokens, index) => {
  const { meta } = tokens[index]!;
  const { line, done } = meta as { line: number; done: boolean };
  return `<input type="checkbox" data-interactive data-line="${line}" aria-label="Done"${done ? ' checked' : ''}>`;
};

/** `- [ ] text` becomes a checkbox that knows which line it came from. */
markdown.core.ruler.after('inline', 'tasks', (state) => {
  state.tokens.forEach((token, index) => {
    if (token.type !== 'inline' || state.tokens[index - 2]?.type !== 'list_item_open') return;
    const first = token.children?.[0];
    const match = first?.type === 'text' ? TASK.exec(first.content) : null;
    if (!first || !match || !token.map) return;
    first.content = first.content.slice(match[0].length).trimStart();
    const task = new state.Token('task', 'input', 0);
    task.meta = { line: token.map[0], done: match[1] !== ' ' };
    token.children!.unshift(task);
    state.tokens[index - 2]!.attrJoin('class', 'task');
  });
});

export function renderMarkdown(text: string): string {
  return markdown.render(text);
}

/** Where to write which character to tick or untick the task on a line. */
export function toggleTask(text: string, line: number): { at: number; mark: string } | null {
  const lines = text.split('\n');
  const match = /^(.*?(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(lines[line] ?? '');
  if (!match) return null;
  const before = lines.slice(0, line).reduce((total, { length }) => total + length + 1, 0);
  return { at: before + match[1]!.length, mark: match[2] === ' ' ? 'x' : ' ' };
}
