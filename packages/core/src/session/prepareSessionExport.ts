import { getTriageSessionState } from '../triage/triageStore.js';
import { getSessionArtefacts } from './artefacts.js';
import { getRecordedSessionAnalysis } from './sessionAnalysisRecord.js';
import { SessionExportError } from './sessionExportError.js';
import {
  buildSessionExportTriageBlock,
  extractContainerIdFromLogs,
  formatSessionExportJson,
  serializeSessionExport,
  type SessionExportDocument,
} from './sessionExport.js';
import { resolveSessionInputFingerprint } from './sessionExportFingerprint.js';

export type PreparedSessionExport = {
  document: SessionExportDocument;
  json: string;
  suggestedFileName: string;
};

export async function prepareSessionExport(
  sessionId: string,
  appVersion: string,
  exportedAt = new Date().toISOString(),
): Promise<PreparedSessionExport> {
  const recorded = getRecordedSessionAnalysis(sessionId);
  if (!recorded) {
    throw new SessionExportError(
      'Session analysis has not been run yet. Analyze the session before exporting JSON.',
    );
  }

  const artefacts = getSessionArtefacts(sessionId);
  const containerId = extractContainerIdFromLogs(artefacts.logs);
  const inputFingerprint = await resolveSessionInputFingerprint(artefacts);
  const triageState = getTriageSessionState(sessionId);
  const triage = buildSessionExportTriageBlock(triageState);

  const document = serializeSessionExport({
    exportedAt,
    appVersion,
    sessionId,
    containerId,
    artefacts,
    analysis: {
      analyzedAt: recorded.analyzedAt,
      ...recorded.analysis,
    },
    inputFingerprint,
    triage,
  });

  const shortId = sessionId.replace(/-/g, '').slice(0, 12);

  return {
    document,
    json: formatSessionExportJson(document),
    suggestedFileName: `airlock-session-${shortId}.json`,
  };
}
