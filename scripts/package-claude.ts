import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { version } from '../package.json';
import marketplace from '../.claude-plugin/marketplace.json';
import plugin from '../.claude-plugin/plugin.json';

const root = path.resolve(import.meta.dir, '..');
const output = path.join(root, '.claude-package');
const release = path.join(root, 'release');
const tag = `v${version}`;
const requestedTag = process.argv[2];
if (requestedTag && requestedTag !== tag) throw new Error(`Expected ${tag}, got ${requestedTag}.`);

const skill = 'skills/reviewroom';
const references = execFileSync('git', ['ls-files', '-z', '--', `${skill}/references/`], {
  cwd: root,
  encoding: 'utf8',
}).split('\0').filter(Boolean);

const files = [
  '.claude-plugin/marketplace.json',
  '.claude-plugin/plugin.json',
  `${skill}/SKILL.md`,
  ...references,
];

for (const file of files) {
  if (!lstatSync(path.join(root, file)).isFile()) {
    throw new Error(`Expected a regular plugin file: ${file}`);
  }
}

rmSync(output, { recursive: true, force: true });
for (const file of files) {
  const destination = path.join(output, file);
  mkdirSync(path.dirname(destination), { recursive: true });
  copyFileSync(path.join(root, file), destination);
}

const pluginManifest = '.claude-plugin/plugin.json';
const manifest = JSON.stringify({ ...plugin, version }, null, 2) + '\n';
writeFileSync(path.join(output, pluginManifest), manifest);

mkdirSync(release, { recursive: true });
const archive = path.join(release, 'reviewroom-claude.zip');
rmSync(archive, { force: true });
const pluginFiles = files.filter((file) => file !== '.claude-plugin/marketplace.json');
execFileSync('zip', ['-X', '-q', archive, ...pluginFiles], { cwd: output });
const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
const url = `https://github.com/abhirup-dev/reviewroom/releases/download/${encodeURIComponent(tag)}/${path.basename(archive)}`;
const hosted = {
  ...marketplace,
  plugins: marketplace.plugins.map((entry) => ({
    ...entry, source: { source: 'archive', url, sha256 },
  })),
};
const catalog = path.join(release, 'marketplace.json');
writeFileSync(catalog, JSON.stringify(hosted, null, 2) + '\n');
console.log(output, archive, catalog);
