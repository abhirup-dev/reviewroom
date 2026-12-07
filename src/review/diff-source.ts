import { hydratePartialDiff, parseDiffFromFile, parsePatchFiles, type FileDiffContentsLoader, type FileDiffMetadata } from '@pierre/diffs';
import type { ChangedFile } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';

type DiffFile = Pick<ChangedFile, 'path' | 'prevPath' | 'status'>;

async function readDiffFiles(app: ReviewApp, file: DiffFile, range: ReviewApp['range']) {
  const read = async (path: string, rev: string) => {
    const contents = await app.services.code.read(path, rev);
    return contents === null ? null : { name: path, contents, cacheKey: `${rev}:${path}` };
  };
  const [oldFile, newFile] = await Promise.all([
    file.status === 'added' ? null : read(file.prevPath ?? file.path, range.base),
    file.status === 'deleted' ? null : read(file.path, range.head),
  ]);
  return { oldFile, newFile };
}

/** Context belongs to the comparison that produced the patch, even after the reader changes ranges. */
const contextReaders = new WeakMap<FileDiffMetadata, () => ReturnType<typeof readDiffFiles>>();
export const loadDiffContext: FileDiffContentsLoader = async (diff) => {
  const files = await contextReaders.get(diff)?.();
  if (files?.newFile && diff.type === 'rename-pure') return { oldFile: null, newFile: files.newFile };
  if (files?.oldFile && files.newFile) return { oldFile: files.oldFile, newFile: files.newFile };
  throw new Error(`Context unavailable for ${diff.name}`);
};

/** Cache the patch by file list, comparison and whitespace preference. Pierre owns each caller's parsed metadata. */
const patches = new WeakMap<readonly ChangedFile[], Map<string, Promise<string | null>>>();

/** All diff surfaces use the provider's patch. Excerpts also load the unchanged context needed to clip by line. */
export async function loadDiffs(app: ReviewApp, files: ChangedFile[], { full = false } = {}) {
  const range = app.range;
  const ignoreWhitespace = app.prefs.ignoreWhitespace;
  const key = `${range.base}..${range.head}${ignoreWhitespace ? ':ws' : ''}`;
  const byKey = patches.get(app.files) ?? new Map<string, Promise<string | null>>();
  patches.set(app.files, byKey);
  if (!byKey.has(key)) byKey.set(key, app.provider.patch?.(range, ignoreWhitespace).catch(() => null) ?? Promise.resolve(null));
  const patch = await byKey.get(key);
  const parsed = new Map((patch ? parsePatchFiles(patch, key) : []).flatMap(p => p.files).map(d => [d.name, d]));

  return Promise.all(files.map(async (file) => {
    if (file.binary) return null;
    const diff = parsed.get(file.path);
    const read = () => readDiffFiles(app, file, range);
    if (diff) contextReaders.set(diff, read);
    if (diff && (!full || !diff.isPartial || diff.type === 'new' || diff.type === 'deleted')) return diff;
    const { oldFile, newFile } = await read();
    if (diff) {
      if (diff.type === 'rename-pure' && newFile) return hydratePartialDiff('merge', diff, { oldFile: null, newFile });
      if (oldFile && newFile) return hydratePartialDiff('merge', diff, { oldFile, newFile });
      return diff;
    }
    return oldFile || newFile ? parseDiffFromFile(oldFile, newFile, { ignoreWhitespace }) : null;
  }));
}
