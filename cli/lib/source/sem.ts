import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PKG } from '../paths';

const execute = promisify(execFile);
let ready: Promise<string> | undefined;

async function installSem() {
  const manifest = Bun.resolveSync('@ataraxy-labs/sem/package.json', PKG);
  const cwd = path.dirname(manifest);
  const binary = path.join(cwd, 'vendor', process.platform === 'win32' ? 'sem.exe' : 'sem');
  const { version } = await Bun.file(manifest).json() as { version: string };
  const check = async () => {
    const { stdout } = await execute(binary, ['--version'], { cwd, timeout: 5_000 });
    if (stdout.trim() !== `sem ${version}`) throw new Error(`Expected sem ${version}, got ${stdout.trim()}`);
  };
  try {
    await check();
    return binary;
  } catch {
    console.error(`Installing the pinned sem ${version} binary for code navigation...`);
  }
  try {
    // Use the locked npm package's installer so it selects and checksums its own release asset.
    await execute(process.execPath, [path.join(cwd, 'scripts', 'postinstall.mjs')], { cwd, timeout: 120_000 });
    await check();
    return binary;
  } catch (error) {
    const result = error as Error & { stderr?: string };
    throw new Error(`Could not install sem ${version}: ${result.stderr?.trim() || result.message}. Check access to the sem GitHub release and retry Reviewroom setup.`, { cause: error });
  }
}

export function ensureSem() {
  return ready ??= installSem().catch((error) => {
    ready = undefined;
    throw error;
  });
}
