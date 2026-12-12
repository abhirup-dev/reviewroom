import { afterEach, beforeEach, expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';
import { tick } from '../testing/wait';
import { menuItem, popMenu } from './menus';

let dom: ReturnType<typeof installDOM>;
let invocations: { rows: { label: string; checked: boolean; enabled: boolean }[] }[];

beforeEach(() => {
  dom = installDOM();
  invocations = [];
  Object.defineProperty(window, '__TAURI_INTERNALS__', {
    configurable: true,
    value: { invoke: async (_command: string, args: typeof invocations[number]) => {
      invocations.push(args);
      return null;
    } },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  dom.restore();
});

function opener() {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  return anchor;
}

test('native rows keep the relevant context for otherwise identical actions', async () => {
  popMenu(opener(), () => [
    menuItem('View call stack · Build', () => {}, { hint: 'cache.go', nativeHint: 'pkg/cache/cache.go:18' }),
    menuItem('View call stack · Build', () => {}, { hint: 'cache.go', nativeHint: 'internal/cache/cache.go:35' }),
    menuItem('View call stack · Build', () => {}, { hint: 'enclosing' }),
    menuItem('After', () => {}, { hint: 'whole file @head' }),
  ]);
  await tick();
  expect(invocations[0].rows.map((row) => row.label)).toEqual([
    'View call stack · Build (pkg/cache/cache.go:18)',
    'View call stack · Build (internal/cache/cache.go:35)',
    'View call stack · Build (enclosing)',
    'After (whole file @head)',
  ]);
});

test('native tracking owns dismissal once the popup is invoked', async () => {
  const selection = Promise.withResolvers<number>();
  Object.defineProperty(window, '__TAURI_INTERNALS__', {
    configurable: true,
    value: { invoke: () => selection.promise },
  });
  let selected = false;
  const closed = Promise.withResolvers<void>();
  popMenu(opener(), () => [menuItem('Native', () => { selected = true; })], { onClose: () => closed.resolve() });
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  selection.resolve(0);
  await closed.promise;
  expect(selected).toBe(true);
});

const dismissals: [string, (anchor: HTMLElement) => void][] = [
  ['outside pointer', () => document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }))],
  ['Escape', () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))],
  ['navigation', () => window.dispatchEvent(new dom.window.Event('pagehide'))],
  ['history navigation', () => window.dispatchEvent(new dom.window.Event('popstate'))],
  ['replacement', () => popMenu(opener(), () => [menuItem('Replacement', () => {})])],
];

test.each(dismissals)('pending menu cancels on %s', async (reason, dismiss) => {
  const anchor = opener();
  const ready = Promise.withResolvers<void>();
  let closed = 0;
  popMenu(anchor, () => [menuItem('Stale', () => {})], { ready: ready.promise, onClose: () => { closed++; } });
  dismiss(anchor);
  await tick();
  expect(closed).toBe(1);
  ready.resolve();
  await tick();
  expect(invocations.flatMap(({ rows }) => rows.map(({ label }) => label))).toEqual(reason === 'replacement' ? ['Replacement'] : []);
});

test('a deferred menu cannot appear after its owner is detached', async () => {
  const anchor = opener();
  const ready = Promise.withResolvers<void>();
  popMenu(anchor, () => [menuItem('Stale', () => {})], { ready: ready.promise });
  anchor.remove();
  ready.resolve();
  await tick();
  expect(invocations).toHaveLength(0);
});

test('a deferred menu opens when ready and a stable owner survives opener repaint', async () => {
  const owner = document.createElement('section');
  const anchor = opener();
  document.body.append(owner);
  owner.append(anchor);
  const ready = Promise.withResolvers<void>();
  popMenu(anchor, () => [menuItem('Ready', () => {})], { owner, ready: ready.promise });
  anchor.replaceWith(document.createElement('button'));
  await tick();
  expect(invocations).toHaveLength(0);
  ready.resolve();
  await tick();
  expect(invocations[0].rows[0].label).toBe('Ready');
});

test('Escape during lazy browser loading prevents a menu appearing', async () => {
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  const closed = Promise.withResolvers<void>();
  popMenu(opener(), () => [menuItem('Stale', () => {})], { onClose: () => closed.resolve() });
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  await closed.promise;
  await import('@ui-sdk/web/menu');
  await tick();
  expect(document.querySelector('ui-menu')).toBeNull();
});
