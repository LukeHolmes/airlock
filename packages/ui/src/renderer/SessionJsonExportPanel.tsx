import React from 'react';

export type SessionJsonExportPanelProps = {
  isExporting: boolean;
  exportMessage: string | null;
  onExport: () => void;
};

export default function SessionJsonExportPanel({
  isExporting,
  exportMessage,
  onExport,
}: SessionJsonExportPanelProps) {
  return (
    <div className="border-t border-[#23272F] pt-3 mt-3">
      <p className="text-[11px] text-[#7E8B9A] mb-3 leading-relaxed">
        Write a schema-versioned JSON file to disk via the save dialog. Includes session metadata,
        artefact log events, SHA-256 fingerprints when available, lightweight analysis, and static
        triage results. Nothing leaves this device.
      </p>
      {exportMessage ? (
        <p
          className="text-[12px] text-[#3DE8D4] font-mono mb-3 break-all"
          data-testid="session-json-export-message"
        >
          {exportMessage}
        </p>
      ) : null}
      <button
        type="button"
        data-testid="export-session-json"
        onClick={onExport}
        disabled={isExporting}
        className="px-3 py-1.5 bg-[#181C22] border border-[#3DE8D4]/40 text-[#3DE8D4] rounded-[4px] text-[12px] font-medium disabled:opacity-50"
      >
        {isExporting ? 'Exporting…' : 'Export session JSON'}
      </button>
    </div>
  );
}
