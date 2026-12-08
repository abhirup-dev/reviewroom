import { ensureSem } from '../cli/lib/source/sem.ts';

try {
  await ensureSem();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
