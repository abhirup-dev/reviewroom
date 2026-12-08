// Build a portable CLI archive for the current architecture.
import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { packageManager, version } from '../package.json';
import { writeReleaseChecksum } from './release-checksum';

const root = path.resolve(import.meta.dir, '..');
const out = path.join(root, 'release');
const platform = { linux: 'linux', darwin: 'macos' }[process.platform as 'linux' | 'darwin'];
const name = `reviewroom-${platform}-${process.arch}`;
const dest = path.join(out, name);

function run(args: string[], cwd = root) {
  const result = Bun.spawnSync(args, { cwd, stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`${args[0]} ${args[1]} exited with status ${result.exitCode}`);
}

function copy(files: string[]) {
  for (const file of files) {
    const target = path.join(dest, file);
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(root, file), target, { recursive: true });
  }
}

if (!platform || !['arm64', 'x64'].includes(process.arch)) {
  throw new Error('Build the CLI release on Linux or macOS, on x64 or arm64.');
}
if (platform === 'linux' && Bun.spawnSync(['getconf', 'GNU_LIBC_VERSION']).exitCode !== 0) {
  throw new Error('The Linux CLI release requires a glibc build host.');
}
const bunVersion = packageManager.replace(/^bun@/, '');
if (Bun.version !== bunVersion) throw new Error(`Build with Bun ${bunVersion} as pinned in package.json.`);
const requestedTag = process.argv[2];
if (requestedTag && requestedTag !== `v${version}`) throw new Error(`The checkout declares v${version}, but the requested tag is ${requestedTag}.`);

run([process.execPath, 'run', 'build']);
rmSync(dest, { recursive: true, force: true });
mkdirSync(path.join(dest, 'bin'), { recursive: true });
copy(['dist', 'cli/lib/assistant-agent', 'schema', 'templates', 'skills', '.claude-plugin', 'README.md', 'package.json', 'bun.lock']);
const launcher = path.join(dest, 'bin/reviewroom');
cpSync(path.join(root, 'scripts/release-launcher.sh'), launcher);
chmodSync(launcher, 0o755);
writeFileSync(path.join(dest, 'release-info'), `${version}\n${bunVersion}\nassistant-setup\n`);
const archive = path.join(out, `${name}.tar.gz`);
run(['tar', '-czf', archive, '-C', out, name]);
await writeReleaseChecksum(archive);
console.log(archive);
