import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function respond(response: ServerResponse, status: number, body: object) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

function isLocalRequest(request: IncomingMessage): boolean {
  const address = request.socket.remoteAddress;
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false;
  try {
    const origin = new URL(request.headers.origin ?? '');
    return (origin.protocol === 'http:' || origin.protocol === 'https:') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) && origin.host === request.headers.host;
  } catch {
    return false;
  }
}

export function createTrackingReportHandler(projectRoot: string) {
  return (request: IncomingMessage, response: ServerResponse) => {
    if (request.method !== 'POST') return respond(response, 405, { error: 'Method not allowed' });
    if (!isLocalRequest(request)) return respond(response, 403, { error: 'Local same-origin request required' });
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) return respond(response, 415, { error: 'JSON required' });
    let bytes = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes <= MAX_REPORT_BYTES) chunks.push(chunk);
    });
    request.on('end', async () => {
      if (bytes > MAX_REPORT_BYTES) return respond(response, 413, { error: 'Report too large' });
      let payload: { runId?: unknown; report?: unknown };
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { runId?: unknown; report?: unknown };
      } catch {
        return respond(response, 400, { error: 'Invalid JSON' });
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return respond(response, 400, { error: 'Invalid report' });
      try {
        if (typeof payload.runId !== 'string' || !UUID_PATTERN.test(payload.runId) || !payload.report || typeof payload.report !== 'object' || Array.isArray(payload.report)) {
          return respond(response, 400, { error: 'Invalid report' });
        }
        const report = payload.report as Record<string, unknown>;
        if (![2, 3].includes(report.version as number) || !Array.isArray(report.samples) || !Array.isArray(report.cycles) || typeof report.summary !== 'object' || report.summary === null) {
          return respond(response, 400, { error: 'Invalid report format' });
        }
        const directory = path.join(projectRoot, 'reports', 'tracking');
        const filename = `${payload.runId}.json`;
        const destination = path.join(directory, filename);
        const temporary = path.join(directory, `${payload.runId}.${randomUUID()}.tmp`);
        await mkdir(directory, { recursive: true });
        try {
          await writeFile(temporary, JSON.stringify(report, null, 2), { flag: 'wx' });
          await rename(temporary, destination);
        } finally {
          await rm(temporary, { force: true });
        }
        respond(response, 200, { path: `reports/tracking/${filename}` });
      } catch {
        respond(response, 500, { error: 'Unable to save report' });
      }
    });
    request.on('error', () => { if (!response.headersSent) respond(response, 400, { error: 'Invalid request' }); });
  };
}
