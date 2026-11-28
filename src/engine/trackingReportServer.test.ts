import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createTrackingReportHandler } from '../../trackingReportServer';

test('local report endpoint saves and updates a run and rejects unauthorized requests', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zarin-report-test-'));
  const server = createServer(createTrackingReportHandler(root));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`;
    const runId = randomUUID();
    const report = { version: 2, status: 'running', summary: { frames: 1 }, cycles: [], samples: [{ frame: 1 }] };
    const send = (body: unknown, requestOrigin = origin) => fetch(`${origin}/__tracking-report`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin }, body: JSON.stringify(body),
    });
    const first = await send({ runId, report });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { path: `reports/tracking/${runId}.json` });
    const updated = await send({ runId, report: { ...report, status: 'completed', samples: [{ frame: 2 }] } });
    assert.equal(updated.status, 200);
    const saved = JSON.parse(await readFile(path.join(root, 'reports', 'tracking', `${runId}.json`), 'utf8'));
    assert.equal(saved.status, 'completed');
    assert.equal(saved.samples[0].frame, 2);
    assert.equal((await send({ runId, report: { ...report, version: 3, analysis: { analysisVersion: 1 } } })).status, 200);
    assert.equal((await send({ runId, report: { ...report, version: 4 } })).status, 400);
    assert.deepEqual(await readdir(path.join(root, 'reports', 'tracking')), [`${runId}.json`]);
    assert.equal((await send({ runId: '../../escape', report })).status, 400);
    assert.equal((await send({ runId, report }, 'http://example.com')).status, 403);
    assert.equal((await send({ runId, report: { version: 2 } })).status, 400);
    const invalid = await fetch(`${origin}/__tracking-report`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{' });
    assert.equal(invalid.status, 400);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
