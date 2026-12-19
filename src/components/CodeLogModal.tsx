/**
 * CodeTrack ACLS/PALS Event Debriefing Timeline Modal (Day & Night Adaptive).
 * Features formula-injection-safe CSV export, landscape Print, category filters, and 2-click safe clear.
 */
import React, { useEffect, useState } from 'react';
import { ClipboardList, Download, Printer, Trash2 } from 'lucide-react';
import type { CodeLogEntry } from '../types/monitor';
import { escapeCsvCell } from '../engine/clinicalHelpers';
import { BRANDING } from '../config/branding';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface CodeLogModalProps {
  open: boolean;
  entries: CodeLogEntry[];
  onClear: () => void;
  onClose: () => void;
}

type LogFilter = 'all' | 'shock' | 'drug' | 'rhythm' | 'vent' | 'sync';

export const CodeLogModal: React.FC<CodeLogModalProps> = ({ open, entries, onClear, onClose }) => {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 3500);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  const shocks = entries.filter((e) => e.category === 'shock').length;
  const drugs = entries.filter((e) => e.category === 'drug').length;
  const filtered =
    filter === 'all' ? entries : entries.filter((e) => e.category === filter);

  const downloadCsv = () => {
    const header = 'Time,ElapsedSec,Category,Title,Detail\n';
    const rows = entries
      .map((e) =>
        [
          escapeCsvCell(e.timestamp),
          String(e.elapsedSec),
          escapeCsvCell(e.category),
          escapeCsvCell(e.title),
          escapeCsvCell(e.detail),
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${BRANDING.exportFilenamePrefix}-codetrack-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearClick = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    onClear();
  };

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(860px,96dvw)]"
      icon={<ClipboardList className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      title="CodeTrack Clinical Debriefing Timeline"
      subtitle={`Events: ${entries.length} · Shocks: ${shocks} · Medications: ${drugs}`}
      headerActions={
        <>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={entries.length === 0}
            className="flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-3 text-[13px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" /> Print
          </button>
          <button
            type="button"
            onClick={downloadCsv}
            disabled={entries.length === 0}
            className="flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md bg-[#0076a3] px-3 text-[13px] font-bold text-white hover:bg-[#005d82] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export CSV
          </button>
          <button
            type="button"
            onClick={handleClearClick}
            disabled={entries.length === 0}
            aria-label={confirmClear ? 'Confirm clear timeline log' : 'Clear timeline log'}
            className={`flex min-h-[36px] cursor-pointer items-center justify-center gap-1 rounded-md border px-2.5 text-[12px] font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              confirmClear
                ? 'border-[#C91423] bg-[#C91423] text-white'
                : 'border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:border-[var(--alnas-heart)] hover:text-[var(--alnas-heart)]'
            }`}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {confirmClear && <span>Confirm Clear</span>}
          </button>
        </>
      }
    >
      <div className="space-y-3 p-4">
        {entries.length > 0 && (
          <div className="vp-print-hide flex flex-wrap gap-1.5" role="group" aria-label="Filter timeline events">
            {(
              [
                { id: 'all', label: `All (${entries.length})` },
                { id: 'shock', label: `Shocks (${shocks})` },
                { id: 'drug', label: `Drugs (${drugs})` },
                { id: 'rhythm', label: 'Rhythms' },
                { id: 'vent', label: 'Ventilator' },
                { id: 'sync', label: 'Remote Sync' },
              ] as { id: LogFilter; label: string }[]
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`min-h-[30px] cursor-pointer rounded-md border px-2.5 text-[12px] font-bold transition ${
                  filter === f.id
                    ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                    : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="rounded-md border border-dashed border-[var(--vp-border)] p-8 text-center text-[13px] text-[var(--vp-muted)]">
            {entries.length === 0
              ? 'No clinical interventions recorded yet. Switch rhythms, deliver shocks, or administer medications to build a timestamped debriefing timeline.'
              : 'No events match this filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--vp-border)] text-[var(--vp-muted)]">
                  <th className="py-2 pr-3 font-semibold">Time</th>
                  <th className="py-2 pr-3 font-semibold">Type</th>
                  <th className="py-2 pr-3 font-semibold">Clinical Event</th>
                  <th className="py-2 text-right font-semibold">Elapsed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--vp-rule)]">
                {filtered.map((e) => (
                  <tr key={e.id} className="hover:bg-[var(--vp-hover)]/40">
                    <td className="vp-num py-2.5 pr-3 text-[var(--vp-muted)]">{e.timestamp}</td>
                    <td className="py-2.5 pr-3">
                      <span className="vp-num rounded border border-[var(--vp-border)] bg-[var(--vp-ground)] px-1.5 py-0.5 text-[12px] font-semibold text-[var(--alnas-cyan-strong)] uppercase">
                        {e.category}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-[var(--vp-text)]">{e.title}</div>
                      {e.detail && <div className="mt-0.5 text-[12px] text-[var(--vp-muted)]">{e.detail}</div>}
                    </td>
                    <td className="vp-num py-2.5 text-right text-[var(--vp-muted)]">T+{e.elapsedSec}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </ClinicalDialog>
  );
};
