import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { analyzeTrackingReport } from '../src/engine/trackingAnalysis';

async function main() {
  const argument = process.argv[2];
  if (!argument) throw new Error('Usage: npm run analyze:tracking -- reports/tracking/<report>.json');
  const directory = await realpath(path.resolve('reports/tracking'));
  const input = await realpath(path.resolve(argument));
  const relative = path.relative(directory, input);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) throw new Error('Report must be inside reports/tracking.');
  const info = await stat(input);
  if (!info.isFile() || info.size > 10 * 1024 * 1024) throw new Error('Report must be a file no larger than 10 MB.');
  const report = JSON.parse(await readFile(input, 'utf8'));
  const result = analyzeTrackingReport(report);
  const output = path.join(directory, `${path.parse(input).name}.analysis.${randomUUID()}.json`);
  await writeFile(output, JSON.stringify(result, null, 2), { flag: 'wx' });
  process.stdout.write(`${path.relative(process.cwd(), output)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Analysis failed.'}\n`);
  process.exitCode = 1;
});
