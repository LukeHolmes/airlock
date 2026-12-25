import type { StaticTriageReport } from './types.js';

export type TriageSessionState =
  | { status: 'pending' }
  | { status: 'running'; startedAt: number }
  | { status: 'complete'; report: StaticTriageReport; startedAt?: number }
  | { status: 'failed'; error: string; failedAt: number };

const triageBySession = new Map<string, TriageSessionState>();

export function initTriageSession(sessionId: string): void {
  triageBySession.set(sessionId, { status: 'pending' });
}

export function markTriageRunning(sessionId: string): void {
  triageBySession.set(sessionId, { status: 'running', startedAt: Date.now() });
}

export function setTriageComplete(sessionId: string, report: StaticTriageReport): void {
  const previous = triageBySession.get(sessionId);
  const startedAt = previous?.status === 'running' ? previous.startedAt : undefined;
  triageBySession.set(sessionId, {
    status: 'complete',
    report,
    ...(startedAt !== undefined ? { startedAt } : {}),
  });
}

export function setTriageFailed(sessionId: string, error: string): void {
  triageBySession.set(sessionId, { status: 'failed', error, failedAt: Date.now() });
}

export function getTriageSessionState(sessionId: string): TriageSessionState | undefined {
  return triageBySession.get(sessionId);
}

export function clearTriageSession(sessionId: string): void {
  triageBySession.delete(sessionId);
}
