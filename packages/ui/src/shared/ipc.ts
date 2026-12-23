/**
 * Airlock IPC Channel Definitions
 *
 * Shared between main process, preload, and renderer.
 * Canonical session contract aligned with @airlock/core session types.
 */

// Session lifecycle channels
export const IPC_CHANNELS = {
  SESSION_CREATE: 'airlock:session:create',
  SESSION_DESTROY: 'airlock:session:destroy',
  SESSION_ANALYZE: 'airlock:session:analyze',
  SESSION_EXPORT: 'airlock:session:export',
  SESSION_JSON_EXPORT: 'airlock:session:export-json',
  SESSION_FLATTENED_PDF_EXPORT: 'airlock:session:export-flattened-pdf',
  SESSION_PLAIN_TEXT_EXPORT: 'airlock:session:export-plain-text',
  SESSION_GET_TRIAGE: 'airlock:session:get-triage',
  CLIPBOARD_PULL_GUEST: 'airlock:clipboard:pull-guest',
  CLIPBOARD_WRITE_SANITISED: 'airlock:clipboard:write-sanitised',
  RECEIPT_VERIFY: 'airlock:receipt:verify',
  RECEIPT_EXPORT_PUBLIC_KEY: 'airlock:receipt:export-public-key',
  RECEIPT_KEY_STATUS: 'airlock:receipt:key-status',

  // Session events (main → renderer)
  SESSION_STARTED: 'airlock:session:started',
  SESSION_ENDED: 'airlock:session:ended',
  SESSION_ERROR: 'airlock:session:error',

  // System
  INSTALL_CRASH_TRAP: 'airlock:system:install-crash-trap',
  GET_VERSION: 'airlock:system:get-version',
  GET_READINESS: 'airlock:system:get-readiness',
  VALIDATE_DROP: 'airlock:system:validate-drop',
  ENSURE_SANDBOX_IMAGE: 'airlock:system:ensure-sandbox-image',
  SANDBOX_SETUP_PROGRESS: 'airlock:sandbox:setup-progress',
  OPEN_SETUP_GUIDE: 'airlock:system:open-setup-guide',
  OPEN_DOCKER_DOWNLOAD: 'airlock:system:open-docker-download',
  REMOVE_DATA_PREVIEW: 'airlock:system:remove-data-preview',
  REMOVE_AIRLOCK_DATA: 'airlock:system:remove-airlock-data',
} as const;

// Type-safe channel names
type IpcChannels = typeof IPC_CHANNELS;
export type IpcChannel = IpcChannels[keyof IpcChannels];

// Canonical session contract (mirrors @airlock/core session/types)

export type NetworkMode = 'isolated' | 'enabled';

export type AirlockInput =
  | {
      type: 'file';
      filePath: string;
      mimeType?: string;
      networkMode?: NetworkMode;
    }
  | {
      type: 'url';
      url: string;
      networkMode?: NetworkMode;
    };

export type AirlockSessionStatus = 'starting' | 'running' | 'error' | 'destroyed';

export type AirlockSession = {
  sessionId: string;
  containerId: string;
  status: AirlockSessionStatus;
  vncUrl?: string;
  metadata: {
    startTime: number;
    endTime?: number;
    exitReason?: 'user_destroy' | 'crash' | 'error';
    inputType: 'file' | 'url';
    networkMode: NetworkMode;
  };
};

export type TriageSessionState =
  | { status: 'pending' }
  | { status: 'running'; startedAt: number }
  | {
      status: 'complete';
      report: import('@airlock/core/browser').StaticTriageReport;
      startedAt?: number;
    }
  | { status: 'failed'; error: string; failedAt: number };

export type SessionTriageSnapshot = {
  sessionId: string;
  state: TriageSessionState;
};

export type SessionAnalysisResult = {
  sessionId: string;
  analysis: {
    summary: string;
    riskLevel: 'low' | 'medium' | 'high';
    observations: string[];
    signals: string[];
    recommendation: string;
  };
};

export type SessionExportResult =
  | { ok: true; filePath: string; pdfPath: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type SessionJsonExportResult =
  | { ok: true; filePath: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type FlattenedPdfExportResult =
  | { ok: true; filePath: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type PlainTextExportResult =
  | { ok: true; filePath: string; truncated: boolean }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type ClipboardPullGuestResult =
  { ok: true; rawLength: number; scrubbed: string; notice: string } | { ok: false; error: string };

export type ClipboardWriteSanitisedResult =
  { ok: true; notice: string } | { ok: false; error: string };

export type ReceiptVerifyResult =
  | {
      ok: true;
      fingerprint: string;
      riskLevel: string;
      fileName: string;
    }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type ReceiptExportPublicKeyResult =
  | { ok: true; filePath: string; fingerprint: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type ReceiptKeyStatus = {
  protectionLevel: 'os-keychain' | 'file-0600';
  warning: string | null;
};

export type RemoveDataPreview = {
  userDataDir: string;
  userDataItems: string[];
  managedContainers: { id: string; name: string }[];
  sandboxImages: string[];
  warnings: string[];
};

export type RemoveAirlockDataResult = {
  ok: true;
  containersRemoved: string[];
  imagesRemoved: string[];
  userDataEntriesRemoved: string[];
  partialErrors: string[];
};
export type RemoveAirlockDataOutcome =
  | RemoveAirlockDataResult
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export type AirlockReadiness = {
  docker: { available: boolean };
  containerEngine: {
    connected: boolean;
    kind: string;
    displayName: string;
    endpoint: string;
    hardeningSupported: boolean;
    hardeningRefusalReason?: string;
  };
  sandboxImage: { available: boolean; image: string };
  canStartSession: boolean;
  setupRequired: boolean;
  pullCandidates: string[];
  buildContext: {
    available: boolean;
    packaged: boolean;
  };
};

export type EnsureSandboxImageResult = {
  image: string;
  source: 'local' | 'pulled' | 'bundled';
  pulledRef?: string;
};

export type SandboxSetupPhase = 'checking' | 'pulling' | 'building' | 'tagging' | 'ready';

export type SandboxSetupErrorCode =
  'docker_unavailable' | 'pull_failed' | 'build_failed' | 'no_strategy';

export type SandboxSetupProgress = {
  phase: SandboxSetupPhase;
  message: string;
  detail?: string;
};

export type EnsureSandboxImageOutcome =
  | { ok: true; result: EnsureSandboxImageResult }
  | { ok: false; code: SandboxSetupErrorCode | 'unknown'; message: string };

export type DropValidationErrorCode =
  | 'not_found'
  | 'not_a_file'
  | 'symlink'
  | 'empty'
  | 'too_large'
  | 'unreadable'
  | 'extension_mismatch';

export type DropValidationResult =
  | {
      ok: true;
      filePath: string;
      mimeType: string;
      extension: string;
      sizeBytes: number;
      sniffedMime: string;
    }
  | {
      ok: false;
      filePath: string;
      code: DropValidationErrorCode;
      message: string;
      sniffedMime?: string;
      extension?: string;
    };

export interface SessionStartedEvent {
  session: AirlockSession;
}

export interface SessionEndedEvent {
  session: AirlockSession;
}

export interface SessionErrorEvent {
  session: AirlockSession;
  error: string;
}

// IPC API interface (exposed to renderer via preload)

export interface AirlockIpcApi {
  createSession(input: AirlockInput): Promise<AirlockSession>;
  destroySession(session: AirlockSession): Promise<AirlockSession>;
  analyzeSession(sessionId: string): Promise<SessionAnalysisResult>;
  exportSession(sessionId: string): Promise<SessionExportResult>;
  exportSessionJson(sessionId: string): Promise<SessionJsonExportResult>;
  exportFlattenedPdf(session: AirlockSession): Promise<FlattenedPdfExportResult>;
  exportPlainText(session: AirlockSession): Promise<PlainTextExportResult>;
  pullGuestClipboardText(containerId: string): Promise<ClipboardPullGuestResult>;
  writeSanitisedClipboard(text: string): Promise<ClipboardWriteSanitisedResult>;
  verifyReceipt(): Promise<ReceiptVerifyResult>;
  exportReceiptPublicKey(): Promise<ReceiptExportPublicKeyResult>;
  getReceiptKeyStatus(): Promise<ReceiptKeyStatus>;
  getSessionTriage(sessionId: string): Promise<SessionTriageSnapshot>;

  onSessionStarted(callback: (event: SessionStartedEvent) => void): () => void;
  onSessionEnded(callback: (event: SessionEndedEvent) => void): () => void;
  onSessionError(callback: (event: SessionErrorEvent) => void): () => void;

  installCrashTrap(): Promise<void>;
  getVersion(): Promise<string>;
  getReadiness(): Promise<AirlockReadiness>;
  validateDrop(filePath: string): Promise<DropValidationResult>;
  ensureSandboxImage(): Promise<EnsureSandboxImageOutcome>;
  onSandboxSetupProgress(callback: (progress: SandboxSetupProgress) => void): () => void;
  openSetupGuide(): Promise<void>;
  openDockerDownload(): Promise<void>;
  previewRemoveAirlockData(): Promise<RemoveDataPreview>;
  removeAirlockData(): Promise<RemoveAirlockDataOutcome>;
  getPathForFile(file: File): string;
  onOpenFile(callback: (filePath: string) => void): () => void;
}

declare global {
  interface Window {
    airlock?: AirlockIpcApi;
  }
}
