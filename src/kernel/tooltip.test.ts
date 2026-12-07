import { expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';

test('a reused control shows its updated title on the next hover', async () => {
  const dom = installDOM();
  const { mountTooltips } = await import('./tooltip');
  const dispose = mountTooltips();
  try {
    const button = document.createElement('button');
    button.title = 'Expand slide';
    document.body.append(button);
    const tooltip = document.querySelector('.rr-tooltip')!;
    const hover = () => button.dispatchEvent(new dom.window.Event('pointerover', { bubbles: true }));
    hover();
    await Bun.sleep(500);
    expect(tooltip.textContent).toBe('Expand slide');
    expect(button.hasAttribute('title')).toBe(false);

    button.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
    button.title = 'Collapse slide';
    hover();
    await Bun.sleep(100);
    expect(tooltip.textContent).toBe('Collapse slide');
    expect(button.hasAttribute('title')).toBe(false);
  } finally {
    dispose();
    dom.restore();
  }
});
