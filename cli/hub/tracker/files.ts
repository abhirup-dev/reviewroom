// The tracker's two files in ~/.reviewroom/ (docs/review-state.md):
//   tracker.json        TrackerConfig. Hand-editable, so it is never overwritten when it doesn't parse (the page shows
//                       why); a write is a read-modify-write that keeps unknown keys and refuses when the file changed
//                       since the caller read it (the agent and the settings view both write it).
//   tracker-state.json  TrackerState. Only the hub writes it; a broken one reads as empty.
import fs from 'node:fs';
import writeFileAtomic from 'write-file-atomic';
import { issueText } from '../../../src/kernel/state/schema.shared.ts';
import type { TrackerConfig as Config, TrackerState as State } from '../../../src/hub/tracker.shared.ts';
import { TrackerConfig, TrackerState, emptyConfig } from './schema.ts';
import { trackerFile, trackerStateFile } from '../../lib/paths.ts';

const read = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
};
const mtime = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null;
const write = (file: string, value: unknown) => writeFileAtomic.sync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });

export type ConfigRead = { config: Config; error: string | null; /** mtime at read; pass back to writeConfig */ version: number | null; exists: boolean };

/** tracker.json, or the defaults (with `error` set) when it is missing, unreadable or broken. Never throws. */
export function readConfig(file = trackerFile()): ConfigRead {
  const version = mtime(file);
  let raw: string | null;
  try {
    raw = read(file);
  } catch (e) {
    return { config: emptyConfig(), error: `${file} could not be read (${(e as Error).message})`, version, exists: true };
  }
  if (raw === null) return { config: emptyConfig(), error: null, version, exists: false };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { config: emptyConfig(), error: `${file} is not valid JSON (${(e as Error).message})`, version, exists: true };
  }
  const parsed = TrackerConfig.safeParse(data);
  if (!parsed.success) return { config: emptyConfig(), error: `${file}: ${issueText(parsed.error)}`, version, exists: true };
  return { config: parsed.data, error: null, version, exists: true };
}

export class ConfigConflict extends Error {}

/**
 * Apply `patch` to tracker.json. `version` is the mtime the caller read (null: the file didn't exist); a different one
 * means someone else wrote it since, and the write is refused. A broken file is refused too: fixing it is the reviewer's.
 */
export function writeConfig(patch: Partial<Config>, version: number | null, file = trackerFile()): ConfigRead {
  const now = readConfig(file);
  if (now.error) throw new ConfigConflict(`${now.error}; fix or delete it first`);
  if (now.version !== version) throw new ConfigConflict(`${file} changed since it was read; reload and try again`);
  write(file, TrackerConfig.parse({ ...now.config, ...patch })); // unknown keys of the file survive (looseObject)
  return readConfig(file);
}

/** tracker-state.json; empty when missing or broken (it only records what the reviewer saw and hid). */
export function readState(file = trackerStateFile()): State {
  try {
    const raw = read(file);
    return TrackerState.parse(raw === null ? {} : JSON.parse(raw));
  } catch {
    return TrackerState.parse({});
  }
}

export function writeState(state: State, file = trackerStateFile()) {
  write(file, state);
}

/** Drop hidden PRs no search returns any more (merged, closed), so the file doesn't grow forever. */
export function pruneState(state: State, live: ReadonlySet<string>): State {
  return {
    hidden: state.hidden.filter((url) => live.has(url)),
  };
}
