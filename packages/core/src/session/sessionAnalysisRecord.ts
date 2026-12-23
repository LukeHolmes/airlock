import type { LightweightAnalysis } from '../analysis/types.js';

export type RecordedSessionAnalysis = {
  analyzedAt: string;
  analysis: LightweightAnalysis;
};

const analysisBySession = new Map<string, RecordedSessionAnalysis>();

export function recordSessionAnalysis(
  sessionId: string,
  analysis: LightweightAnalysis,
  analyzedAt: string,
): void {
  analysisBySession.set(sessionId, { analyzedAt, analysis });
}

export function getRecordedSessionAnalysis(sessionId: string): RecordedSessionAnalysis | undefined {
  return analysisBySession.get(sessionId);
}

export function clearRecordedSessionAnalysis(sessionId: string): void {
  analysisBySession.delete(sessionId);
}
