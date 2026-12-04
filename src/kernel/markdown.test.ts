import { afterAll, expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';

// DOMPurify binds to the global window when it loads
const dom = installDOM();
afterAll(() => dom.restore());
const { proseRemoved, renderMarkdown, sanitizeProse } = await import('./markdown.ts');

test('a bare rr: line embeds', () => {
  expect(renderMarkdown('see\n\nrr:code/a.go#L1\t\n\nafter')).toContain('<rr-embed ref="rr:code/a.go#L1"></rr-embed>');
});

test('Mermaid fences become inert diagram elements with escaped source; other code stays code', () => {
  const html = renderMarkdown('```mermaid\nflowchart TD\nA["<img src=x onerror=alert(1)>"] --> B\n```');
  expect(html).toContain('<rr-mermaid>');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
  expect(renderMarkdown('```ts\nconst x = 1;\n```')).toContain('<pre><code class="language-ts">');
  expect(sanitizeProse('<rr-mermaid>flowchart TD\nA --> B</rr-mermaid>')).toContain('<rr-mermaid>');
});

test('rr: links and images become chips and embeds', () => {
  expect(renderMarkdown('[x](rr:code/a.go#L1)')).toContain('<rr-ref ref="rr:code/a.go#L1">x</rr-ref>');
  expect(renderMarkdown('![cap](rr:doc/s)')).toContain('<rr-embed ref="rr:doc/s" caption="cap"></rr-embed>');
});

test('backticked and bare inline rr: refs become chips while placeholders stay code', () => {
  expect(renderMarkdown('Added `rr:tour/convergence/merge`.')).toBe('<p>Added <rr-ref ref="rr:tour/convergence/merge"></rr-ref>.</p>\n');
  expect(renderMarkdown('On rr:tour/convergence/s1, see rr:code/a.go#L1-5.')).toBe('<p>On <rr-ref ref="rr:tour/convergence/s1"></rr-ref>, see <rr-ref ref="rr:code/a.go#L1-5"></rr-ref>.</p>\n');
  expect(renderMarkdown('Did you check rr:tour/convergence/s1? See rr:doc/overview! Also rr:doc/notes…')).toBe(
    '<p>Did you check <rr-ref ref="rr:tour/convergence/s1"></rr-ref>? See <rr-ref ref="rr:doc/overview"></rr-ref>! Also <rr-ref ref="rr:doc/notes"></rr-ref>…</p>\n',
  );
  expect(renderMarkdown('Format: `rr:tour/<chapter>/<step>` or `rr:doc/`.')).toBe('<p>Format: <code>rr:tour/&lt;chapter&gt;/&lt;step&gt;</code> or <code>rr:doc/</code>.</p>\n');
});

test('inline rr: refs inside explicit Markdown link labels never nest <rr-ref>', () => {
  expect(renderMarkdown('[`rr:doc/topic`](https://example.com)')).toBe(
    '<p><a href="https://example.com" target="_blank" rel="noopener"><code>rr:doc/topic</code></a></p>\n',
  );
  expect(renderMarkdown('[see rr:doc/topic](https://example.com)')).toBe(
    '<p><a href="https://example.com" target="_blank" rel="noopener">see rr:doc/topic</a></p>\n',
  );
  expect(renderMarkdown('[`rr:doc/x`](rr:doc/y)')).toBe('<p><rr-ref ref="rr:doc/y"><code>rr:doc/x</code></rr-ref></p>\n');
});

test('only rr-ref and rr-embed survive sanitising; javascript: links go', () => {
  expect(renderMarkdown('<rr-check id="t">x</rr-check>[a](javascript:alert(1))')).not.toMatch(/rr-check|javascript/);
});

test('outside links open in a new tab, raw HTML ones too; rr: links stay', () => {
  expect(renderMarkdown('[a](https://x.dev)')).toBe('<p><a href="https://x.dev" target="_blank" rel="noopener">a</a></p>\n');
  expect(renderMarkdown('<a href="https://x.dev">a</a>')).toContain('target="_blank"');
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
