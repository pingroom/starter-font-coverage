import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { step, exportAnalysis } from './engine.js';
import { readJson } from './storage.js';
import { mockApi, CONFIG, ROOM_CODE, id } from './mock.js';

const fixture = await readJson(new URL('../examples/font.json', import.meta.url), 65536);
for (const choice of ['full', 'basic', 'reverse', 'unknown']) {
  const directory = await mkdtemp(join(tmpdir(), 'font-demo-'));
  try {
    const now = () => '2026-01-01T09:00:00.000Z', api = mockApi(now);
    const options = { client: api.client, directory, input: fixture, config: CONFIG, token: 'offline-fixture-token', room: ROOM_CODE, now };
    assert.equal((await step(options)).status, 'pending');
    api.answer(id(1), choice); const result = await step(options);
    if (choice === 'unknown') { assert.equal(result.analysis, null); await assert.rejects(exportAnalysis(directory, fixture)); }
    else {
      const exported = await exportAnalysis(directory, fixture); assert.equal(exported.analysis.stack.id, choice);
      if (choice === 'basic') { assert.equal(exported.status, 'failed'); assert.equal(exported.analysis.assignments, null); assert.equal(exported.analysis.counts.missing, 2); }
      else { assert.equal(exported.analysis.counts.covered, 3); assert.equal(exported.analysis.findings[0].scalars[0].fontId, choice === 'full' ? 'ui' : 'symbols'); }
    }
    assert.equal(api.calls.filter(call => call.method === 'POST').length, 1);
    console.log(JSON.stringify({ choice, status: result.status, analysis: result.analysis }, null, 2));
  } finally { await rm(directory, { recursive: true, force: true }); }
}
