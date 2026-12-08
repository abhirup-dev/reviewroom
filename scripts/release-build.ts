import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { productName } from '../app/tauri.conf.json';
import { packageManager, version } from '../package.json';
import { writeReleaseChecksum } from './release-checksum';

const root = path.resolve(import.meta.dir, '..');
const app = path.join(root, 'app');
const release = path.join(root, 'release');
const macTargets = ['aarch64-apple-darwin', 'x86_64-apple-darwin'];
const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: { help: { type: 'boolean', short: 'h' }, plan: { type: 'boolean' } },
  allowPositionals: true,
});

if (values.help) {
  console.log('Usage: bun run release:build [vX.Y.Z] [--plan]');
  console.log('Build the Linux CLI for this CPU or a universal macOS app and DMG.');
  console.log('--plan prints the selected build without installing dependencies.');
  process.exit(0);
}
if (positionals.length > 1) throw new Error('Expected at most one release tag.');
const [tag] = positionals;
if (tag && tag !== `v${version}`) throw new Error(`Expected v${version}, got ${tag}.`);

type Env = Record<string, string | undefined>;

function capture(args: string[], env: Env = process.env) {
  if (!Bun.which(args[0], { PATH: env.PATH })) return '';
  const result = Bun.spawnSync(args, { cwd: app, env, stdout: 'pipe', stderr: 'pipe' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : '';
}

function run(args: string[], env: Env = process.env) {
  const result = Bun.spawnSync(args, { cwd: root, env, stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`${args.join(' ')} exited with status ${result.exitCode}.`);
}

function readyMacRust(cargoHome: string, env: Env): Env | undefined {
  // Trust an installed Rustup, not commands found through PATH (for example, mise auto-install shims).
  const bin = path.join(cargoHome, 'bin');
  const rustup = path.join(bin, 'rustup');
  if (!existsSync(rustup) || path.basename(realpathSync(rustup)) !== 'rustup') return;
  const probeEnv = { ...env, CARGO_HOME: cargoHome, RUSTUP_AUTO_INSTALL: '0' };
  const toolchain = capture([rustup, 'show', 'active-toolchain'], probeEnv).split(/\s+/)[0];
  if (!toolchain) return;
  const selected = { ...probeEnv, RUSTUP_TOOLCHAIN: toolchain };
  const cargo = capture([rustup, 'which', 'cargo'], selected);
  const rustc = capture([rustup, 'which', 'rustc'], selected);
  if (!cargo || !rustc || path.dirname(cargo) !== path.dirname(rustc)) return;
  const installed = capture([rustup, 'target', 'list', '--installed'], selected).split(/\s+/);
  if (!macTargets.every((target) => installed.includes(target))) return;
  console.log(`Using Rustup toolchain ${toolchain} in ${path.dirname(cargo)}`);
  return { ...selected, RUSTC: rustc, PATH: [path.dirname(cargo), bin, env.PATH].filter(Boolean).join(path.delimiter) };
}

async function macBuildEnv(): Promise<Env> {
  if (!capture(['xcrun', '--sdk', 'macosx', '--show-sdk-path'])) {
    throw new Error('Install the Xcode command line tools or select Xcode before building the macOS app.');
  }
  const targetDir = path.resolve(app, process.env.CARGO_TARGET_DIR ?? 'target');
  const env: Env = { ...process.env, CARGO_TARGET_DIR: targetDir };
  const installed = readyMacRust(path.resolve(env.CARGO_HOME ?? path.join(os.homedir(), '.cargo')), env);
  if (installed) return installed;

  const toolchain = path.join(app, 'target', 'release-toolchain');
  const cargoHome = path.join(toolchain, 'cargo');
  const rust = '1.94.0';
  const local: Env = {
    ...env, CARGO_HOME: cargoHome, RUSTUP_HOME: path.join(toolchain, 'rustup'),
    RUSTUP_TOOLCHAIN: rust, PATH: `${path.join(cargoHome, 'bin')}${path.delimiter}${env.PATH ?? ''}`,
  };
  const cached = readyMacRust(cargoHome, local);
  if (cached) return cached;

  console.log(`Installing Rust ${rust} and both macOS targets in ${toolchain}`);
  mkdirSync(toolchain, { recursive: true });
  const scratch = mkdtempSync(path.join(toolchain, 'bootstrap-'));
  try {
    const response = await fetch('https://sh.rustup.rs', { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Could not download rustup (HTTP ${response.status}).`);
    const installer = path.join(scratch, 'rustup-init.sh');
    await Bun.write(installer, response);
    run(['sh', installer, '-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', rust], local);
    run([path.join(cargoHome, 'bin', 'rustup'), 'target', 'add', ...macTargets], local);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const ready = readyMacRust(cargoHome, local);
  if (!ready) throw new Error(`Rust ${rust} was installed but could not resolve both macOS targets in ${toolchain}.`);
  return ready;
}

const platform = process.platform;
const arch = process.arch;
if (!['linux', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) {
  throw new Error(`Unsupported build host ${platform}/${arch}. Use glibc Linux or macOS on x64 or arm64.`);
}

const linux = platform === 'linux';
if (linux && !capture(['getconf', 'GNU_LIBC_VERSION']).startsWith('glibc ')) {
  throw new Error('The Linux CLI release requires a glibc build host.');
}
const appleSilicon = !linux && (arch === 'arm64' || capture(['sysctl', '-n', 'hw.optional.arm64']) === '1');
const host = linux ? `Linux ${arch}` : `macOS ${appleSilicon ? 'arm64' : 'x64'}`;
const target = linux ? `Linux ${arch} CLI` : 'universal macOS app and DMG (arm64 + x64)';
console.log(`Build ${target} on ${host}`);
if (values.plan) process.exit(0);

const bunVersion = packageManager.replace(/^bun@/, '');
if (Bun.version !== bunVersion) throw new Error(`Build with Bun ${bunVersion} as pinned in package.json.`);
const env = linux ? process.env : await macBuildEnv();
run([process.execPath, 'install', '--frozen-lockfile'], env);
if (linux) {
  run([process.execPath, 'run', 'release:cli', ...(tag ? [tag] : [])], env);
} else {
  const target = 'universal-apple-darwin';
  run([process.execPath, 'run', 'app-build', '--target', target, '--bundles', 'app,dmg'], { ...env, CI: 'true' });
  const name = `${productName}_${version}_universal.dmg`;
  const archive = path.join(release, name);
  mkdirSync(release, { recursive: true });
  copyFileSync(path.join(env.CARGO_TARGET_DIR!, target, 'release', 'bundle', 'dmg', name), archive);
  await writeReleaseChecksum(archive);
  console.log(archive);
}
