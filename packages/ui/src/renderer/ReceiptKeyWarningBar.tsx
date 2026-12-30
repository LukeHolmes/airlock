import React from 'react';
import { X } from 'lucide-react';

export type ReceiptKeyWarningBarProps = {
  message: string;
  onDismiss: () => void;
};

/**
 * Full-width notice below the app header when receipt key storage is degraded.
 */
export default function ReceiptKeyWarningBar({ message, onDismiss }: ReceiptKeyWarningBarProps) {
  return (
    <div
      role="status"
      data-testid="receipt-key-warning-bar"
      className="flex items-start justify-between gap-3 px-4 py-2.5 border-b border-[#FF6A2B]/30 bg-[#FF6A2B]/10 no-drag z-10"
    >
      <p className="text-[12px] leading-snug text-[#FF6A2B] flex-1 min-w-0">{message}</p>
      <button
        type="button"
        data-testid="receipt-key-warning-dismiss"
        onClick={onDismiss}
        className="shrink-0 rounded-[4px] p-1 text-[#FF6A2B] hover:bg-[#FF6A2B]/15 border border-transparent hover:border-[#FF6A2B]/30"
        aria-label="Dismiss receipt key notice"
      >
        <X size={14} />
      </button>
    </div>
  );
}
