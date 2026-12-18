/**
 * CodeTrack ACLS/PALS Event Debriefing Timeline Modal (Day & Night Adaptive).
 */
import React from 'react';
import { ClipboardList, Download, Trash2 } from 'lucide-react';
import type { CodeLogEntry } from '../types/monitor';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface CodeLogModalProps {
  open: boolean;
  entries: CodeLogEntry[];
  onClear: () => void;
  onClose: () => void;
}

export const CodeLogModal: React.FC<CodeLogModalProps> = ({ open, entries, onClear, onClose }) => {
  const shocks = entries.filter((e) => e.category === 'shock').length;
  const drugs = entries.filter((e) => e.category === 'drug').length;

  const downloadCsv = () => {
    const header = 'Time,ElapsedSec,Category,Title,Detail\n';
    const rows = entries
      .map(
        (e) =>
          `"${e.timestamp}",${e.elapsedSec},"${e.category}","${e.title.replace(/"/g, '""')}","${e.detail.replace(/"/g, '""')}"`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alnas-vitalpulse-codetrack-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(820px,96dvw)]"
      icon={<ClipboardList className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      title="CodeTrack Clinical Debriefing Timeline"
      subtitle={`Events: ${entries.length} · Shocks: ${shocks} · Medications: ${drugs}`}
      headerActions={
        <>
          <button
            type="button"
            onClick={downloadCsv}
            disabled={entries.length === 0}
            className="flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md bg-[#005a9c] px-3 text-xs font-bold text-white hover:bg-[#0077b6] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear timeline log"
            className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:border-[var(--alnas-heart)] hover:text-[var(--alnas-heart)]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </>
      }
    >
      <div className="p-4">
        {entries.length === 0 ? (
          <div className="rounded-md border border-dashed border-[var(--vp-border)] p-8 text-center text-xs text-[var(--vp-muted)]">
            No clinical interventions recorded yet. Switch rhythms, deliver shocks, or administer medications to build a timestamped debriefing timeline.
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--vp-border)] text-[var(--vp-muted)]">
                <th className="py-2 pr-3 font-semibold">Time</th>
                <th className="py-2 pr-3 font-semibold">Type</th>
                <th className="py-2 pr-3 font-semibold">Clinical Event</th>
                <th className="py-2 text-right font-semibold">Elapsed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--vp-rule)]">
              {entries.map((e) => (
                <tr key={e.id} className="hover:bg-[var(--vp-hover)]/40">
                  <td className="font-mono-num py-2.5 pr-3 text-[var(--vp-muted)]">{e.timestamp}</td>
                  <td className="py-2.5 pr-3">
                    <span className="font-mono-num rounded border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1.5 py-0.5 text-xs font-semibold text-[var(--alnas-cyan-strong)] uppercase">
                      {e.category}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-[var(--vp-text)]">{e.title}</div>
                    {e.detail && <div className="mt-0.5 text-xs text-[var(--vp-muted)]">{e.detail}</div>}
                  </td>
                  <td className="font-mono-num py-2.5 text-right text-[var(--vp-muted)]">T+{e.elapsedSec}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </ClinicalDialog>
  );
};
