// Where reviewroom's own files live: the package (templates, built client) and the per-user home.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { json, jsonFile } from './review-store.ts';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DIST = path.join(PKG, 'dist');
/** The shipped ast-grep binary, independent of a global install: the assistant's PATH gets it (the skill takes line
 *  numbers from it). */
export const astGrepBinary = () => path.join(path.dirname(Bun.resolveSync('@ast-grep/cli/package.json', PKG)), process.platform === 'win32' ? 'ast-grep.exe' : 'ast-grep');
/** ~/.reviewroom, or REVIEWROOM_HOME. PR reviews' clones live in reposDir (repos.ts), by default its repos/. */
export const homeDir = () => process.env.REVIEWROOM_HOME || path.join(os.homedir(), '.reviewroom');
export const registryDir = () => path.join(homeDir(), 'sessions');
/** The hub's record (`reviewroom hub`, one per machine) and its log when started in the background. */
export const hubFile = () => path.join(homeDir(), 'hub.json');
export const hubLog = () => path.join(homeDir(), 'hub.log');
/** The reviewer's settings for this machine: publicOrigin (ADR 0001), assistant defaults, reviewAgentPromptFile, reposDir. */
export const settingsFile = () => path.join(homeDir(), 'config.json');
const settings = () => jsonFile(homeDir(), json('config.json', z.looseObject({}), { bad: 'throw', mode: 0o600 }));
/** config.json as written ({} when there is none); a broken one throws, so it is reported, never overwritten. */
export const readSettings = (): Record<string, unknown> => settings().read() ?? {};
/** Sets one key of config.json (null removes it), keeping the others; written atomically. */
export function saveSetting(key: string, value: unknown) {
  const { [key]: _, ...rest } = readSettings();
  settings().write(value === null ? rest : { ...rest, [key]: value });
}
/** Root for both PR and local review folders. */
export const reviewsDir = () => path.join(homeDir(), 'reviews');
/** HOME for harness bootstrap/state, separate from the native agent's real HOME and login. */
export const assistantHome = () => path.resolve(homeDir(), 'assistant');
/** The reviewer's saved layouts (<name>.json), shared by every review on this machine. */
export const layoutsDir = () => path.join(homeDir(), 'layouts');
/** Which saved layout is the reviewer's default: { "layout": "<name>" }. */
export const defaultLayoutFile = () => path.join(homeDir(), 'default-layout.json');
/** The hub's PR tracker: what to watch (the reviewer and the agent edit it) and what the reviewer saw or hid (the hub's). */
export const trackerFile = () => path.join(homeDir(), 'tracker.json');
