import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { StaticTriageReport } from '../triage/types.js';
import {
  SESSION_EXPORT_SCHEMA_VERSION,
  buildSessionExportTriageBlock,
  extractContainerIdFromLogs,
  formatSessionExportJson,
  serializeSessionExport,
  type SessionExportDocument,
} from './sessionExport.js';

const baseArtefacts = {
  sessionId: '11111111-1111-4111-8111-111111111111',
  input: { type: 'file' as const, value: '/tmp/report.pdf' },
  metadata: {
    startTime: 1_700_000_000_000,
    endTime: 1_700_000_060_000,
    exitReason: 'user_destroy' as const,
    inputType: 'file' as const,
    networkMode: 'isolated' as const,
  },
  logs: [
    {
      ts: 1_700_000_000_200,
      event: 'SESSION_CREATED',
      payload: {
        sessionId: '11111111-1111-4111-8111-111111111111',
        containerId: 'abc123deadbeef',
      },
    },
    {
      ts: 1_700_000_000_100,
      event: 'INPUT_RECEIVED',
      payload: { sessionId: '11111111-1111-4111-8111-111111111111', type: 'file' },
    },
  ],
};

const baseAnalysis = {
  analyzedAt: '2026-11-09T11:30:00.000Z',
  summary: 'Isolated file session completed normally.',
  riskLevel: 'low' as const,
  observations: ['File opened read-only inside the sandbox.'],
  signals: ['Container reached running state.'],
  recommendation: 'No further action required for this session.',
};

const minimalTriageReport = {
  schemaVersion: 2,
  completedAt: '2026-11-09T11:00:05.000Z',
  durationMs: 1200,
  input: {
    fileName: 'report.pdf',
    sizeBytes: 42,
    sha256: 'ab'.repeat(32),
    declaredExtension: '.pdf',
    detectedMime: 'application/pdf',
    magicMatchesExtension: true,
  },
  findings: {
    exifFieldCount: 0,
    exifHighlights: [],
    yara: [],
    pdf: undefined,
    office: undefined,
    xray: {
      hiddenText: [],
      invisibleUnicode: [],
      qrCodes: [],
      urls: [],
    },
  },
  riskLevel: 'none' as const,
  indicators: [],
  statusMessage: 'No known risk indicators found (static checks)',
  toolErrors: [],
};

test('serializeSessionExport builds a versioned document with triage and sorted logs', () => {
  const document = serializeSessionExport({
    exportedAt: '2026-11-09T12:00:00.000Z',
    appVersion: '0.5.0',
    sessionId: baseArtefacts.sessionId,
    containerId: 'abc123deadbeef',
    artefacts: baseArtefacts,
    analysis: baseAnalysis,
    inputFingerprint: {
      fileName: 'report.pdf',
      sizeBytes: 42_000,
      mimeType: 'application/pdf',
      extension: '.pdf',
      sha256: 'deadbeef'.repeat(8),
    },
    triage: {
      status: 'complete',
      startedAt: '2026-11-09T11:00:03.000Z',
      completedAt: '2026-11-09T11:00:05.000Z',
      report: minimalTriageReport as StaticTriageReport,
    },
  });

  assert.equal(document.schemaVersion, SESSION_EXPORT_SCHEMA_VERSION);
  assert.equal(document.session.sessionId, baseArtefacts.sessionId);
  assert.equal(document.analysis.analyzedAt, baseAnalysis.analyzedAt);
  assert.equal(document.triage.status, 'complete');
  assert.equal(document.artefacts.logs[0].event, 'INPUT_RECEIVED');
  assert.equal(document.artefacts.logs[1].event, 'SESSION_CREATED');
});

test('formatSessionExportJson is stable JSON with trailing newline', () => {
  const document = serializeSessionExport({
    exportedAt: '2026-11-09T12:00:00.000Z',
    appVersion: '0.5.0',
    sessionId: baseArtefacts.sessionId,
    artefacts: baseArtefacts,
    analysis: baseAnalysis,
    triage: { status: 'unavailable' },
  });

  const json = formatSessionExportJson(document);
  assert.match(json, /\n$/);
  const parsed = JSON.parse(json) as SessionExportDocument;
  assert.equal(parsed.schemaVersion, SESSION_EXPORT_SCHEMA_VERSION);
});

test('extractContainerIdFromLogs prefers the latest container id', () => {
  const logs = [
    { ts: 1, event: 'SESSION_CREATED', payload: { containerId: 'old' } },
    { ts: 2, event: 'SESSION_DESTROYED', payload: { containerId: 'new' } },
  ];
  assert.equal(extractContainerIdFromLogs(logs), 'new');
});

test('buildSessionExportTriageBlock maps lifecycle timestamps', () => {
  assert.deepEqual(buildSessionExportTriageBlock(undefined), { status: 'unavailable' });
  assert.deepEqual(buildSessionExportTriageBlock({ status: 'pending' }), { status: 'pending' });

  const running = buildSessionExportTriageBlock({
    status: 'running',
    startedAt: 1_700_000_000_000,
  });
  assert.equal(running.status, 'running');
  assert.equal(running.startedAt, new Date(1_700_000_000_000).toISOString());

  const failed = buildSessionExportTriageBlock({
    status: 'failed',
    error: 'timeout',
    failedAt: 1_700_000_001_000,
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'timeout');
  assert.equal(failed.failedAt, new Date(1_700_000_001_000).toISOString());
});
