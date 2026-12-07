import { expect, test } from 'bun:test';
import { renderAsync } from 'pele/lazy';

test('untrusted diagram directives cannot enable active links or remote images', async () => {
  const result = await renderAsync('flowchart TD\n A[Hello] --> B[World]\n click A "javascript:alert(1)"', { links: false, images: false, measurer: { width: (text, size) => text.length * size * 0.6 } });
  expect(result.svg).not.toContain('javascript:');
  expect(result.svg).not.toContain('<script');
});
