import { WALKTHROUGH_FILE } from '../../src/kernel/state/files.shared.ts';
// All slide browser tests share the existing demo-repo setup.
import { beforeEach } from 'bun:test';
import path from 'node:path';
import { setup } from '../../e2e/fixture.ts';
export { browser } from '../../e2e/fixture.ts';
import { slideCases, writeSlideCase } from './cases.ts';

export function setupSlides(adversarial = false) {
  const fixture = setup(), file = path.join(fixture.dir, WALKTHROUGH_FILE);
  beforeEach(() => writeSlideCase(fixture.dir, adversarial ? slideCases.audit : slideCases.demo));
  return { ...fixture, file };
}
