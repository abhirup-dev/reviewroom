import { expect, test } from 'bun:test';
import { parseViewports } from './render.ts';

test('a viewport named twice is measured once (a slide must not pair with itself)', () => {
  expect(parseViewports('1280x800, 1280x800,1440x900')).toEqual([{ width: 1280, height: 800 }, { width: 1440, height: 900 }]);
});
