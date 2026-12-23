import type { LightweightAnalysis } from '../analysis/types.js';
import type { StaticTriageReport } from '../triage/types.js';
import type { TriageSessionState } from '../triage/triageStore.js';
import type { SessionArtefacts } from './artefacts.js';
import type { AirlockSession } from './types.js';

/** Document schema version for `docs/session-export.schema.json`. */
export const SESSION_EXPORT_SCHEMA_VERSION = 3;

export type SessionExportFileFingerprint = {
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  extension: string;
  sha256: string;
};

export type SessionExportUrlFingerprint = {
  url: string;
};

export type SessionExportAnalysisBlock = LightweightAnalysis & {
  analyzedAt: string;
};

export type SessionExportTriageStatus =
  'unavailable' | 'pending' | 'running' | 'complete' | 'failed';

export type SessionExportTriageBlock = {
  status: SessionExportTriageStatus;
  startedAt?: string;
  completedAt?: string;
  failedAt?: string;
  error?: string;
  report?: StaticTriageReport;
};

export type SessionExportSerializerInput = {
  exportedAt: string;
  appVersion: string;
  sessionId: string;
  containerId?: string;
  artefacts: SessionArtefacts;
  analysis: SessionExportAnalysisBlock;
  inputFingerprint?: SessionExportFileFingerprint | SessionExportUrlFingerprint;
  triage: SessionExportTriageBlock;
};

export type SessionExportDocument = {
  schemaVersion: typeof SESSION_EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  appVersion: string;
  session: {
    sessionId: string;
    containerId?: string;
    metadata: AirlockSession['metadata'];
    input: SessionArtefacts['input'];
    inputFingerprint?: SessionExportFileFingerprint | SessionExportUrlFingerprint;
  };
  artefacts: {
    logs: SessionArtefacts['logs'];
  };
  analysis: SessionExportAnalysisBlock;
  triage: SessionExportTriageBlock;
};

function sortLogsDeterministically(logs: SessionArtefacts['logs']): SessionArtefacts['logs'] {
  return [...logs].sort((left, right) => {
    if (left.ts !== right.ts) {
      return left.ts - right.ts;
    }
    return left.event.localeCompare(right.event);
  });
}

export function buildSessionExportTriageBlock(
  state: TriageSessionState | undefined,
): SessionExportTriageBlock {
  if (!state) {
    return { status: 'unavailable' };
  }

  switch (state.status) {
    case 'pending':
      return { status: 'pending' };
    case 'running':
      return {
        status: 'running',
        startedAt: new Date(state.startedAt).toISOString(),
      };
    case 'complete':
      return {
        status: 'complete',
        ...(state.startedAt !== undefined
          ? { startedAt: new Date(state.startedAt).toISOString() }
          : {}),
        completedAt: state.report.completedAt,
        report: state.report,
      };
    case 'failed':
      return {
        status: 'failed',
        failedAt: new Date(state.failedAt).toISOString(),
        error: state.error,
      };
    default:
      return { status: 'unavailable' };
  }
}

export function extractContainerIdFromLogs(logs: SessionArtefacts['logs']): string | undefined {
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const payload = logs[i].payload;
    const containerId = payload?.containerId;
    if (typeof containerId === 'string' && containerId.length > 0) {
      return containerId;
    }
  }
  return undefined;
}

/**
 * Pure JSON document builder for opt-in session export. Does not read the filesystem or network.
 */
export function serializeSessionExport(input: SessionExportSerializerInput): SessionExportDocument {
  return {
    schemaVersion: SESSION_EXPORT_SCHEMA_VERSION,
    exportedAt: input.exportedAt,
    appVersion: input.appVersion,
    session: {
      sessionId: input.sessionId,
      ...(input.containerId ? { containerId: input.containerId } : {}),
      metadata: input.artefacts.metadata,
      input: input.artefacts.input,
      ...(input.inputFingerprint ? { inputFingerprint: input.inputFingerprint } : {}),
    },
    artefacts: {
      logs: sortLogsDeterministically(input.artefacts.logs),
    },
    analysis: input.analysis,
    triage: input.triage,
  };
}

export function formatSessionExportJson(document: SessionExportDocument, pretty = true): string {
  return pretty ? `${JSON.stringify(document, null, 2)}\n` : JSON.stringify(document);
}
