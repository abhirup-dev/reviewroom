// tracker.json in ~/.reviewroom/ (docs/review-state.md): TrackerConfig, read and written like a review's files
// (review-store.ts). Hand-editable, so it is never overwritten when it doesn't parse (the page shows why); a write keeps
// unknown keys and refuses when the file changed since the caller read it (the agent and the settings view both write it).
import path from 'node:path';
import { errorText } from '../../../src/kernel/errors.shared.ts';
import type { TrackerConfig as Config } from '../../../src/hub/tracker.shared.ts';
import { TrackerConfig, emptyConfig } from './schema.ts';
import { trackerFile } from '../../lib/paths.ts';
import { json, jsonFile } from '../../lib/review-store.ts';

const configFile = (file: string) => jsonFile(path.dirname(file), json(path.basename(file), TrackerConfig, { bad: 'throw', mode: 0o600 }));

export type ConfigRead = { config: Config; error: string | null; /** mtime at read; pass back to writeConfig */ version: number | null; exists: boolean };

/** tracker.json, or the defaults (with `error` set) when it is missing, unreadable or broken. Never throws. */
export function readConfig(file = trackerFile()): ConfigRead {
  const f = configFile(file);
  const version = f.modifiedAt();
  try {
    const config = f.read();
    return { config: config ?? emptyConfig(), error: null, version, exists: config !== null };
  } catch (e) {
    return { config: emptyConfig(), error: errorText(e), version, exists: true };
  }
}

export class ConfigConflict extends Error {}

/**
 * Apply `patch` to tracker.json. `version` is the mtime the caller read (null: the file didn't exist); a different one
 * means someone else wrote it since, and the write is refused. A broken file is refused too: fixing it is the reviewer's.
 */
export function writeConfig(patch: Partial<Config>, version: number | null, file = trackerFile()): ConfigRead {
  const now = readConfig(file);
  if (now.error) throw new ConfigConflict(now.error);
  if (now.version !== version) throw new ConfigConflict(`${file} changed since it was read; reload and try again`);
  configFile(file).write(TrackerConfig.parse({ ...now.config, ...patch })); // unknown keys of the file survive (looseObject)
  return readConfig(file);
}
