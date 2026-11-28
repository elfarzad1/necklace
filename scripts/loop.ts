/**
 * Teacher-student loop, one command per iteration:
 *   npm run loop -- --tracker=mediapipe --label="staggered pose"
 *
 * Teacher: the bending mannequin scene with exactly known motion (src/engine/trackingBenchmark.ts).
 * Student: the real tracker -> solver -> smoother pipeline (or an oracle for self-tests).
 * Output : a small scorecard, a diff against the baseline, and a pass/fail exit code.
 *
 * Flags: --tracker=mediapipe|oracle  --mode=deterministic|realtime  --seed=1
 *        --scenarios=still,fast  --render  --headed  --cpu-throttle=4  --label=text
 *        --update-baseline  --name=run-name
 *        oracle only: --bias-y=9 --bias-x=0 --noise=0 --lag=0 --width-scale=1
 */
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { buildScorecard, compareScorecards, type Scorecard } from '../src/engine/scorecard';
import type { HeadlessResult, HeadlessRunOptions } from '../src/lab/headless';

const root = resolve(import.meta.dirname, '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? 'true'];
}));
const num = (key: string, fallback: number) => (args[key] !== undefined ? Number(args[key]) : fallback);

const trackerKind = (args.tracker ?? 'mediapipe') as 'mediapipe' | 'oracle';
const mode = (args.mode ?? 'deterministic') as 'deterministic' | 'realtime';
const seed = num('seed', 1);
const runOptions: HeadlessRunOptions = {
  tracker: trackerKind,
  mode,
  seed,
  render: args.render === 'true',
  scenarios: args.scenarios ? (args.scenarios.split(',') as HeadlessRunOptions['scenarios']) : undefined,
  oracle: trackerKind === 'oracle' ? {
    biasYPercent: num('bias-y', 0), biasXPercent: num('bias-x', 0), noisePercent: num('noise', 0),
    lagFrames: num('lag', 0), widthScale: num('width-scale', 1),
  } : undefined,
};

const mime: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.task': 'application/octet-stream',
};

async function main() {
  const hasMediapipe = existsSync(join(root, 'node_modules/@mediapipe/tasks-vision'));
  if (trackerKind === 'mediapipe') {
    const missing = ['public/mediapipe/wasm', 'public/models/face_landmarker.task'].filter((p) => !existsSync(join(root, p)));
    if (!hasMediapipe) throw new Error('npm install first (@mediapipe/tasks-vision missing)');
    if (missing.length) console.warn(`warning: ${missing.join(', ')} missing; run "npm run setup:mediapipe" (CDN fallback may be used for models).`);
  }

  const outdir = join(root, '.lab-build');
  await build({
    entryPoints: [join(root, 'src/lab/headless.ts')], bundle: true, format: 'esm', splitting: true,
    outdir, platform: 'browser', target: 'es2022', logLevel: 'error',
    external: hasMediapipe ? [] : ['@mediapipe/tasks-vision'],
  });

  const roots = [outdir, root, join(root, 'public')];
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const candidates = url === '/' ? [join(root, 'lab-harness/index.html')]
      : url.startsWith('/bundle/') ? [join(outdir, url.slice(8))]
      : url.startsWith('/src/') ? [join(root, normalize(url))]
      : [join(root, 'public', normalize(url))];
    const file = candidates.find((c) => roots.some((r) => c.startsWith(r)) && existsSync(c));
    if (!file) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;

  const browser = await chromium.launch({
    headless: args.headed !== 'true',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 540, height: 720 } });
    page.on('console', (m) => { const t = m.text(); if (t.startsWith('LAB ') || m.type() === 'error') console.log(`  [page] ${t}`); });
    page.on('pageerror', (e) => console.error('  [pageerror]', e.message));
    if (num('cpu-throttle', 1) > 1) {
      const client = await page.context().newCDPSession(page);
      await client.send('Emulation.setCPUThrottlingRate', { rate: num('cpu-throttle', 1) });
    }
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction('window.__zarinLab !== undefined', undefined, { timeout: 15000 });
    console.log(`running: tracker=${trackerKind} mode=${mode} seed=${seed}`);
    const result = await page.evaluate((o) => window.__zarinLab.run(o), runOptions as never) as HeadlessResult;

    const meta = { ...result.meta, label: args.label ?? null, cpuThrottle: num('cpu-throttle', 1), oracle: runOptions.oracle ? JSON.stringify(runOptions.oracle) : null };
    const card: Scorecard = buildScorecard(result.samples, meta);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = args.name ?? `${stamp}-${trackerKind}`;
    const dir = join(root, 'reports/loop');
    mkdirSync(join(dir, 'runs'), { recursive: true });
    writeFileSync(join(dir, 'runs', `${name}.json`), JSON.stringify({ ...result, scorecard: card, snapshots: undefined }));
    writeFileSync(join(dir, `latest.${trackerKind}.scorecard.json`), JSON.stringify(card, null, 2));
    result.snapshots.forEach((s, i) => writeFileSync(join(dir, 'runs', `${name}.${s.scenario}-${s.frame}.jpg`), Buffer.from(s.image.split(',')[1], 'base64')));

    printCard(card);
    const baselinePath = join(dir, `baseline.${trackerKind}.json`);
    let exitCode = 0;
    if (args['update-baseline'] === 'true') {
      writeFileSync(baselinePath, JSON.stringify(card, null, 2));
      console.log(`\nbaseline updated -> reports/loop/baseline.${trackerKind}.json`);
    } else if (existsSync(baselinePath)) {
      const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Scorecard;
      const cmp = compareScorecards(baseline, card);
      console.log(`\nvs baseline (trackingScore ${baseline.overall.trackingScore} -> ${card.overall.trackingScore}):`);
      if (!cmp.verdicts.length) console.log('  no meaningful change');
      for (const v of cmp.verdicts) console.log(`  ${v.change === 'regression' ? 'REGRESSION ' : 'improvement '} ${v.scenario}.${v.metric}: ${v.baseline} -> ${v.current}`);
      console.log(cmp.passed ? 'RESULT: PASS' : 'RESULT: FAIL');
      if (!cmp.passed) exitCode = 1;
    } else {
      console.log('\nno baseline yet; re-run with --update-baseline to record this run as the reference.');
    }
    appendFileSync(join(dir, 'history.jsonl'), JSON.stringify({ at: meta.createdAt, tracker: trackerKind, mode, seed, label: args.label ?? null, trackingScore: card.overall.trackingScore, absP95: card.overall.absP95, residualP95: card.overall.residualP95, lagMs: card.overall.lagMs, detectionP95Ms: card.overall.detectionP95Ms }) + '\n');
    process.exitCode = exitCode;
  } finally {
    await browser.close();
    server.close();
  }
}

function printCard(card: Scorecard) {
  const pad = (v: unknown, n: number) => String(v ?? '—').padStart(n);
  console.log(`\n${'scenario'.padEnd(12)} ${pad('det%', 5)} ${pad('abs95', 6)} ${pad('biasX', 6)} ${pad('biasY', 6)} ${pad('resid95', 7)} ${pad('wRatio', 6)} ${pad('wErr95', 6)} ${pad('roll95', 6)} ${pad('lagMs', 5)}`);
  for (const [id, s] of Object.entries(card.scenarios)) {
    console.log(`${id.padEnd(12)} ${pad(s.detectionRate, 5)} ${pad(s.absP95, 6)} ${pad(s.biasX, 6)} ${pad(s.biasY, 6)} ${pad(s.residualP95, 7)} ${pad(s.widthRatio, 6)} ${pad(s.widthErrP95, 6)} ${pad(s.rollErrP95Deg, 6)} ${pad(s.lagMs, 5)}`);
  }
  const o = card.overall;
  console.log(`\ntrackingScore=${o.trackingScore}  detectionP95=${o.detectionP95Ms}ms (face ${o.faceP95Ms ?? '—'} / shoulder ${o.shoulderP95Ms ?? '—'})   [errors in % of neck width]`);
}

main().catch((e) => { console.error(e); process.exit(2); });
