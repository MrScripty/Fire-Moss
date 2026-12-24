import { describe, expect, it } from 'vitest';
import { renderMarkdown, toggleTask } from '../src/lib/markdown/render';

describe('markdown', () => {
  it('formats what people write', () => {
    expect(renderMarkdown('# Plan\n\n**now** and _then_')).toBe(
      '<h1>Plan</h1>\n<p><strong>now</strong> and <em>then</em></p>\n',
    );
    expect(renderMarkdown('one\ntwo')).toContain('one<br>\ntwo');
    expect(renderMarkdown('| a |\n| - |\n| b |')).toContain('<td>b</td>');
  });

  it('never lets a note run code or load anything', () => {
    const html = renderMarkdown(
      [
        '<script>alert(1)</script>',
        '<img src=x onerror=alert(1)>',
        '![pic](https://example.org/track.png)',
        '[go](javascript:alert(1))',
        '[go](data:text/html,hi)',
        '[ok](https://example.org/" onclick="alert(1))',
      ].join('\n\n'),
    );
    expect(html).not.toMatch(/<(script|img)/);
    expect(html).not.toMatch(/href="(javascript|data):/);
    expect(html).not.toMatch(/<a[^>]* onclick/);
  });

  it('opens links outside the board', () => {
    expect(renderMarkdown('https://example.org')).toContain(
      '<a href="https://example.org" target="_blank" rel="noopener noreferrer" data-interactive="">',
    );
  });

  it('turns task lists into checkboxes that know their line', () => {
    const text = 'Today\n\n- [ ] moss\n- [x] fire\n- [link](https://example.org)';
    const html = renderMarkdown(text);
    expect(html).toMatch(/data-line="2" aria-label="Done"> *moss/);
    expect(html).toMatch(/data-line="3" aria-label="Done" checked> *fire/);
    expect(html.match(/<input/g)).toHaveLength(2);
    const { at, mark } = toggleTask(text, 2)!;
    expect(text.slice(0, at) + mark + text.slice(at + 1)).toContain('- [x] moss');
    expect(toggleTask(text, 3)).toEqual({ at: text.indexOf('x]'), mark: ' ' });
    expect(toggleTask(text, 0)).toBeNull();
    expect(toggleTask(text, 99)).toBeNull();
  });
});
