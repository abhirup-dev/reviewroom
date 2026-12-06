import fs from 'node:fs';
import path from 'node:path';
import { type Global } from '../lib/args.ts';
import { needCheckout } from '../lib/config.ts';
import { exportWalkthrough } from '../lib/walkthrough-export.ts';

type ExportOptions = Global & { out?: string; allowStale?: boolean };

export async function cmdExport(repo: string | null, dir: string, options: ExportOptions) {
  const checkout = needCheckout(repo, dir);
  const { html, filename } = await exportWalkthrough(checkout, dir, options.allowStale);
  const output = path.resolve(options.out ?? filename);
  fs.writeFileSync(output, html);
  console.log(output);
}
