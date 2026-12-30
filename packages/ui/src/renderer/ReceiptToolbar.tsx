import React from 'react';
import type { ReceiptExportPublicKeyResult, ReceiptVerifyResult } from '../shared/ipc.js';

export type ReceiptToolbarIpc = {
  verifyReceipt(): Promise<ReceiptVerifyResult>;
  exportReceiptPublicKey(): Promise<ReceiptExportPublicKeyResult>;
};

export type ReceiptToolbarProps = {
  ipc: ReceiptToolbarIpc;
  onStatusMessage: (message: string) => void;
  onError: (message: string) => void;
};

export default function ReceiptToolbar({ ipc, onStatusMessage, onError }: ReceiptToolbarProps) {
  const handleVerify = async () => {
    const result = await ipc.verifyReceipt();
    if (result.ok) {
      onStatusMessage(
        `Signature valid for ${result.fileName} (static risk: ${result.riskLevel}). Key ${result.fingerprint.slice(0, 20)}…`,
      );
    } else if (!result.canceled) {
      onError(result.error);
    }
  };

  const handleExportKey = async () => {
    const result = await ipc.exportReceiptPublicKey();
    if (result.ok) {
      onStatusMessage(`Public key exported to ${result.filePath}`);
    } else if (!result.canceled) {
      onError(result.error);
    }
  };

  return (
    <div className="flex items-center gap-2" data-testid="receipt-toolbar">
      <button
        type="button"
        data-testid="receipt-verify"
        onClick={() => void handleVerify()}
        className="px-2.5 py-1 rounded-[4px] text-[11px] font-mono border border-[#23272F] text-[#AAB3BE] hover:border-[#3DE8D4]/40"
      >
        Verify receipt
      </button>
      <button
        type="button"
        data-testid="receipt-export-public-key"
        onClick={() => void handleExportKey()}
        className="px-2.5 py-1 rounded-[4px] text-[11px] font-mono border border-[#23272F] text-[#AAB3BE] hover:border-[#3DE8D4]/40"
      >
        Export public key
      </button>
    </div>
  );
}
