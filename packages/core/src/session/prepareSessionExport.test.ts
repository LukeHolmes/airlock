import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerSessionRecord } from './artefacts.js';
import { analyzeSession } from './analyzeSession.js';
import { prepareSessionExport } from './prepareSessionExport.js';
import { SessionExportError } from './sessionExportError.js';
import { clearRecordedSessionAnalysis } from './sessionAnalysisRecord.js';
import { SESSION_EXPORT_SCHEMA_VERSION } from './sessionExport.js';

const sessionId = '22222222-2222-4222-8222-222222222222';

test('prepareSessionExport rejects when analysis was not recorded', async () => {
  clearRecordedSessionAnalysis(sessionId);
  registerSessionRecord(
    sessionId,
    { type: 'url', value: 'https://example.com' },
    {
      startTime: 1,
      endTime: 2,
      exitReason: 'user_destroy',
      inputType: 'url',
      networkMode: 'isolated',
    },
  );

  await assert.rejects(
    () => prepareSessionExport(sessionId, '0.5.0', '2026-01-01T00:00:00.000Z'),
    (error: unknown) => {
      assert.ok(error instanceof SessionExportError);
      assert.match(error.message, /analysis has not been run/i);
      return true;
    },
  );
});

test('prepareSessionExport builds JSON after analyzeSession', async () => {
  clearRecordedSessionAnalysis(sessionId);
  registerSessionRecord(
    sessionId,
    { type: 'url', value: 'https://example.com/doc' },
    {
      startTime: 1_700_000_000_000,
      endTime: 1_700_000_060_000,
      exitReason: 'user_destroy',
      inputType: 'url',
      networkMode: 'isolated',
    },
  );

  await analyzeSession(sessionId, '2026-06-01T10:00:00.000Z');
  const prepared = await prepareSessionExport(sessionId, '0.5.0', '2026-06-01T11:00:00.000Z');

  assert.equal(prepared.document.schemaVersion, SESSION_EXPORT_SCHEMA_VERSION);
  assert.equal(prepared.document.analysis.analyzedAt, '2026-06-01T10:00:00.000Z');
  assert.equal(prepared.document.exportedAt, '2026-06-01T11:00:00.000Z');
  assert.match(prepared.suggestedFileName, /^airlock-session-[a-f0-9]{12}\.json$/);
  assert.match(prepared.json, /"sessionId": "22222222-2222-4222-8222-222222222222"/);
});
