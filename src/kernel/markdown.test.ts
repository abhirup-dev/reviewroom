import { afterAll, expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';

// DOMPurify binds to the global window when it loads
const dom = installDOM();
afterAll(() => dom.restore());
const { proseRemoved, renderMarkdown, sanitizeProse } = await import('./markdown.ts');

// rr: links become chips and embeds, bare or backticked; placeholders and link labels stay as written; outside links
// open in a new tab
test.each([
  ['see\n\nrr:code/a.go#L1\t\n\nafter', '<rr-embed ref="rr:code/a.go#L1"></rr-embed>'],
  ['[x](rr:code/a.go#L1)', '<rr-ref ref="rr:code/a.go#L1">x</rr-ref>'],
  ['![cap](rr:doc/s)', '<rr-embed ref="rr:doc/s" caption="cap"></rr-embed>'],
  ['Added `rr:tour/convergence/merge`.', '<p>Added <rr-ref ref="rr:tour/convergence/merge"></rr-ref>.</p>\n'],
  ['On rr:tour/convergence/s1, see rr:code/a.go#L1-5.', '<p>On <rr-ref ref="rr:tour/convergence/s1"></rr-ref>, see <rr-ref ref="rr:code/a.go#L1-5"></rr-ref>.</p>\n'],
  ['Did you check rr:tour/convergence/s1? See rr:doc/overview! Also rr:doc/notes…', '<p>Did you check <rr-ref ref="rr:tour/convergence/s1"></rr-ref>? See <rr-ref ref="rr:doc/overview"></rr-ref>! Also <rr-ref ref="rr:doc/notes"></rr-ref>…</p>\n'],
  ['Format: `rr:tour/<chapter>/<step>` or `rr:doc/`.', '<p>Format: <code>rr:tour/&lt;chapter&gt;/&lt;step&gt;</code> or <code>rr:doc/</code>.</p>\n'],
  ['[`rr:doc/topic`](https://example.com)', '<p><a href="https://example.com" target="_blank" rel="noopener"><code>rr:doc/topic</code></a></p>\n'],
  ['[see rr:doc/topic](https://example.com)', '<p><a href="https://example.com" target="_blank" rel="noopener">see rr:doc/topic</a></p>\n'],
  ['[`rr:doc/x`](rr:doc/y)', '<p><rr-ref ref="rr:doc/y"><code>rr:doc/x</code></rr-ref></p>\n'],
  ['[a](https://x.dev)', '<p><a href="https://x.dev" target="_blank" rel="noopener">a</a></p>\n'],
  ['<a href="https://x.dev">a</a>', 'target="_blank"'],
])('%p renders', (md, html) => expect(renderMarkdown(md)).toContain(html));

test('Mermaid fences become inert diagram elements with escaped source; other code stays code', () => {
  const html = renderMarkdown('```mermaid\nflowchart TD\nA["<img src=x onerror=alert(1)>"] --> B\n```');
  expect(html).toContain('<rr-mermaid>');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
  expect(renderMarkdown('```ts\nconst x = 1;\n```')).toContain('<pre><code class="language-ts">');
  expect(sanitizeProse('<rr-mermaid>flowchart TD\nA --> B</rr-mermaid>')).toContain('<rr-mermaid>');
});

test('only rr-ref and rr-embed survive sanitising; javascript: links go', () => {
  expect(renderMarkdown('<rr-check id="t">x</rr-check>[a](javascript:alert(1))')).not.toMatch(/rr-check|javascript/);
});

test('rr: links never open in a new tab', () => {
  expect(renderMarkdown('<a href="rr:doc/s">a</a>')).not.toContain('target');
});

test('proseRemoved names what the walkthrough sanitizer takes out, once each', () => {
  expect(proseRemoved('<p onclick="x()">a</p><script>1</script><script>2</script><rr-ref ref="rr:sym/X">X</rr-ref><rr-check id="c">c</rr-check>')).toEqual(['onclick on <p>', '<script>', '<rr-check>']);
  expect(proseRemoved('<p>fine <a href="rr:code/a.go#L1">a</a></p>')).toEqual([]);
});

test('walkthrough prose keeps a Mermaid diagram\'s preset class, not handlers', () => {
  expect(sanitizeProse('<rr-mermaid class="rr-diagram-delta" onclick="x()">flowchart LR\nA --&gt; B</rr-mermaid>')).toBe('<rr-mermaid class="rr-diagram-delta">flowchart LR\nA --&gt; B</rr-mermaid>');
});

test('walkthrough prose is display-only: no styles, forms, media, svg or script URLs', () => {
  const html = '<p style="position:fixed">a <a href="javascript:x()">j</a> <a href="rr:code/a.go#L1">r</a></p><form><input></form><img src="https://e.vil/x.png"><svg><script>1</script></svg><rr-code ref="data:x">n</rr-code>';
  expect(sanitizeProse(html)).toBe('<p>a <a target="_blank" rel="noopener">j</a> <a href="rr:code/a.go#L1">r</a></p><rr-code>n</rr-code>');
  expect(proseRemoved(html)).toEqual(['style on <p>', 'href on <a>', '<form>', '<input>', '<img>', '<svg>', 'ref on <rr-code>']);
});

test('comment breaks preserve Markdown structure and leave ordinary prose unchanged', () => {
  const comment = (src: string) => renderMarkdown(src, { breaks: true });
  expect(comment('a\nb\n\nc')).toBe('<p>a<br>b</p>\n<p>c</p>\n');
  expect(comment('- one\ncontinued\n- two')).toContain('<li>one<br>continued</li>\n<li>two</li>');
  expect(comment('```\na\nb\n```')).toContain('<code>a\nb\n</code>');
  expect(comment('a  \nb\\\nc')).toBe('<p>a<br>b<br>c</p>\n');
  expect(renderMarkdown('a\nb')).toBe('<p>a\nb</p>\n');
});
