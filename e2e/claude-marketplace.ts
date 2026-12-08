// Run after package:claude. Exercise the hosted release without publishing it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { version } from '../package.json';

const host = Object.values(networkInterfaces()).flat().find((nic) => nic?.family === 'IPv4' && !nic.internal)?.address;
if (!host) throw new Error('The smoke test needs a non-loopback IPv4 address for Claude’s HTTPS archive download.');
const release = process.argv[2] ?? path.join(import.meta.dir, '../release');
const catalog = await Bun.file(path.join(release, 'marketplace.json')).json();
const archive = Bun.file(path.join(release, 'reviewroom-claude.zip'));
const plugin = catalog.plugins[0];
const tagged = `/releases/download/v${version}`;
const archivePath = `${tagged}/reviewroom-claude.zip`;
if (!new URL(plugin.source.url).pathname.endsWith(archivePath)) throw new Error('The archive URL must use the release tag.');

const scratch = mkdtempSync(path.join(tmpdir(), 'reviewroom-claude-'));
try {
  const cert = path.join(scratch, 'cert.pem');
  const key = path.join(scratch, 'key.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${host}`,
    '-addext', `subjectAltName=IP:${host}`, '-keyout', key, '-out', cert,
  ], { stdio: 'pipe' });
  const latest = '/releases/latest/download/marketplace.json';
  const server = Bun.serve({
    hostname: host, port: 0, tls: { cert: readFileSync(cert), key: readFileSync(key) },
    fetch(request): Response {
      switch (new URL(request.url).pathname) {
        case latest: return Response.redirect(new URL(`${tagged}/marketplace.json`, request.url));
        case `${tagged}/marketplace.json`: return Response.json(catalog);
        case archivePath: return Response.redirect(new URL('/assets/reviewroom-claude.zip', request.url));
        case '/assets/reviewroom-claude.zip': return new Response(archive);
        default: return new Response('Not found', { status: 404 });
      }
    },
  });
  plugin.source.url = new URL(archivePath, server.url).href;
  const env = {
    ...process.env, CLAUDE_CONFIG_DIR: path.join(scratch, 'config'),
    CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(scratch, 'plugins'),
    NODE_EXTRA_CA_CERTS: cert, NO_PROXY: host, DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };

  async function claude(args: string[]) {
    const child = Bun.spawn(['claude', 'plugin', ...args], { cwd: scratch, env, stdout: 'pipe', stderr: 'inherit', timeout: 120_000 });
    const [stdout, exit] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    if (exit !== 0) throw new Error(`Claude plugin ${args[0]} failed (${exit})\n${stdout}`);
    return stdout;
  }

  try {
    await claude(['install', 'reviewroom', '--marketplace', new URL(latest, server.url).href]);
    const installed = JSON.parse(await claude(['list', '--json'])) as { id: string; version: string; enabled: boolean }[];
    if (!installed.some((entry) => entry.id === 'reviewroom@reviewroom' && entry.version === version && entry.enabled)) {
      throw new Error(`Expected Reviewroom ${version} to be installed and enabled.`);
    }
    const details = await claude(['details', 'reviewroom']);
    if (!/Skills\s+\(1\)\s+reviewroom/.test(details)) throw new Error(`Expected the Reviewroom skill.\n${details}`);
    console.log(`Installed and enabled reviewroom@reviewroom ${version} from the hosted bundle.`);
  } finally {
    await server.stop(true);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
