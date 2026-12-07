import { expect, test } from 'bun:test';
import { parseGraph } from '../source/entities.ts';
import { callLine, markSites } from './sites.ts';
import { walk } from './tree.ts';

const src = [
  'func (f *A) Build() error {', //  1
  '  // Build calls install', //    2
  '  f.installer = nil', //          3
  '  f.install(x)', //               4
  '  f.install(y)', //               5
  '}', //                            6
  'func (f *A) install(x int) {', // 7
  '  log(x)', //                     8
  '}', //                            9
];

test('callLine: the first whole-word use in the body, not the declaration line, a comment or a longer name', () => {
  expect(callLine(src, 1, 6, 'install')).toBe(4);
  expect(callLine(src, 7, 9, 'install')).toBeUndefined();
  expect(callLine(src, 1, 6, 'Missing')).toBeUndefined();
});

test('markSites: the caller is the node on the callers side, the node above on the callees side', () => {
  const g = parseGraph(JSON.stringify({
    entities: [
      { id: 'a.go::struct::A', name: 'A', entityType: 'struct', filePath: 'a.go', startLine: 20, endLine: 21 },
      { id: 'a.go::method::Build', name: 'Build', entityType: 'method', filePath: 'a.go', startLine: 1, endLine: 6, parentId: 'a.go::struct::A' },
      { id: 'a.go::method::install', name: 'install', entityType: 'method', filePath: 'a.go', startLine: 7, endLine: 9, parentId: 'a.go::struct::A' },
      { id: 'a.go::function::log', name: 'log', entityType: 'function', filePath: 'a.go', startLine: 11, endLine: 12 },
    ],
    edges: [
      { fromEntity: 'a.go::method::Build', toEntity: 'a.go::method::install', refType: 'calls' },
      { fromEntity: 'a.go::method::install', toEntity: 'a.go::function::log', refType: 'calls' },
    ],
  }));
  const read = (p: string) => (p === 'a.go' ? src : null);
  const install = g.entities.get('a.go::method::install')!, build = g.entities.get('a.go::method::Build')!;
  const down = walk(g, build, 'callees', 2).side;
  markSites(g, build, down, 'callees', { read, changed: (p, line) => p === 'a.go' && line === 4 });
  expect(down.nodes[0]).toMatchObject({ name: 'install', at: 4, atChanged: true, container: 'A', owner: 'a.go::struct::A' });
  expect(down.nodes[0].side.nodes[0]).toMatchObject({ name: 'log', at: 8 });
  expect(down.nodes[0].side.nodes[0].atChanged).toBeUndefined();
  expect(down.nodes[0].side.nodes[0].owner).toBeUndefined();
  const up = walk(g, install, 'callers', 1).side;
  markSites(g, install, up, 'callers', { read });
  expect(up.nodes[0]).toMatchObject({ name: 'Build', at: 4 });
});
