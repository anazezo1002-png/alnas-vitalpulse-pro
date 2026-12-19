/**
 * Dual-Device Wi-Fi / Mobile Hotspot QR Pairing & Classroom Sync Modal (Day & Night Adaptive).
 */
import React, { useEffect, useState } from 'react';
import { Check, Columns2, Copy, Info, Monitor, QrCode, RefreshCw, Smartphone, Users, Wifi, Wind } from 'lucide-react';
import type { RoomRoster, ViewMode } from '../types/monitor';
import { generateRoomCode, type NetworkInfo, type SyncStatus, type SyncTransport } from '../sync/useRoomSync';
import { ClinicalDialog } from './ui/ClinicalDialog';

interface SyncPairModalProps {
  open: boolean;
  roomCode: string;
  onChangeRoomCode: (code: string) => void;
  roster: RoomRoster;
  syncStatus: SyncStatus;
  syncTransport?: SyncTransport;
  networkInfo: NetworkInfo | null;
  buildPairUrl: (targetMode: ViewMode) => string;
  onClose: () => void;
}

export const SyncPairModal: React.FC<SyncPairModalProps> = ({
  open,
  roomCode,
  onChangeRoomCode,
  roster,
  syncStatus,
  syncTransport = 'local-tab',
  networkInfo,
  buildPairUrl,
  onClose,
}) => {
  const [targetRole, setTargetRole] = useState<'controller' | 'monitor' | 'ventilator' | 'dual_icu'>('controller');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [joinInput, setJoinInput] = useState(roomCode);
  const [copied, setCopied] = useState(false);

  const pairUrl = buildPairUrl(targetRole);
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const isPrivateHost =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    /^192\.168\./.test(hostname) ||
    /^10\./.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname);
  const sanitizeRoom = (raw: string) =>
    raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

  useEffect(() => {
    setJoinInput(roomCode);
  }, [roomCode]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    import('qrcode')
      .then((mod) =>
        mod.default.toDataURL(pairUrl, {
          width: 220,
          margin: 2,
          color: { dark: '#080b11', light: '#ffffff' },
        })
      )
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, pairUrl]);

  const copyLink = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(pairUrl);
      } else {
        const tmp = document.createElement('input');
        tmp.value = pairUrl;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        document.body.removeChild(tmp);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const rosterParts = [
    roster.monitors > 0 ? `${roster.monitors}M` : null,
    roster.controllers > 0 ? `${roster.controllers}C` : null,
    roster.studios > 0 ? `${roster.studios}S` : null,
    (roster.ventilators || 0) > 0 ? `${roster.ventilators}V` : null,
    (roster.dualIcus || 0) > 0 ? `${roster.dualIcus}D` : null,
  ].filter(Boolean);

  return (
    <ClinicalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="w-[min(740px,96dvw)]"
      icon={<QrCode className="h-5 w-5 text-[var(--alnas-cyan)]" />}
      title={isPrivateHost ? 'Dual-Device Wi-Fi / Hotspot Pairing & Classroom Sync' : 'Live Cloud Remote Pairing & Classroom Sync'}
      subtitle={
        isPrivateHost
          ? 'Scan QR on Android or iPhone to control this monitor live (<15 ms) — works 100% offline on Hotspot'
          : 'Scan QR on any phone or tablet worldwide (Wi-Fi, 4G, 5G) to control this monitor in real time'
      }
    >
      <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-12">
        <div className="flex flex-col items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-4 sm:col-span-5">
          <div className="mb-3 grid w-full grid-cols-2 gap-1 border-b border-[var(--vp-border)] pb-2">
            {(
              [
                { id: 'controller', label: 'Phone Remote', icon: Smartphone },
                { id: 'monitor', label: 'Cardiac Screen', icon: Monitor },
                { id: 'ventilator', label: 'Dräger Screen', icon: Wind },
                { id: 'dual_icu', label: 'Dual ICU', icon: Columns2 },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTargetRole(id)}
                className={`flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded border text-[12px] font-bold transition ${
                  targetRole === id
                    ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                    : 'border-[var(--vp-border)] bg-[var(--vp-surface)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="QR Code to pair phone with Al Nas VitalPulse monitor"
              className="h-48 w-48 rounded-md border border-[var(--vp-border)] bg-white p-1.5"
            />
          ) : (
            <div className="flex h-48 w-48 items-center justify-center rounded-md bg-[var(--vp-surface)] text-xs text-[var(--vp-muted)]">
              Generating QR...
            </div>
          )}

          <div className="mt-3 text-center">
            <div className="vp-num text-base font-extrabold text-[var(--alnas-cyan-strong)]">
              ROOM {roomCode}
            </div>
            <div className="mt-0.5 text-[13px] text-[var(--vp-muted)]">
              {targetRole === 'controller'
                ? 'Opens Mobile Instructor Remote'
                : targetRole === 'ventilator'
                ? 'Opens Fullscreen Dräger Ventilator'
                : targetRole === 'dual_icu'
                ? 'Opens Dual Cardiopulmonary ICU Station'
                : 'Opens Fullscreen Bedside Monitor (1-to-Many)'}
            </div>
          </div>
        </div>

        <div className="space-y-3 sm:col-span-7">
          <div className="flex items-center justify-between rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] px-3 py-2.5 text-[13px]">
            <div className="flex items-center gap-2">
              <Wifi
                className={`h-4 w-4 ${
                  syncStatus === 'connected' ? 'text-[var(--alnas-emerald)]' : 'text-[var(--alnas-warm)]'
                }`}
              />
              <span className="font-bold text-[var(--vp-text)]">
                {syncStatus === 'connected'
                  ? syncTransport === 'cloud-wss'
                    ? 'Cloud WSS Sync Active (Global)'
                    : 'LAN WebSocket Sync Active'
                  : syncStatus === 'connecting'
                  ? 'Connecting to Sync Server...'
                  : 'Local Multi-Tab Sync'}
              </span>
            </div>
            <div className="vp-num flex items-center gap-1.5 text-[13px] text-[var(--alnas-cyan-strong)]">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{roster.total} device(s)</span>
              {rosterParts.length > 0 && (
                <span className="text-[var(--vp-muted)]">({rosterParts.join(' / ')})</span>
              )}
            </div>
          </div>

          <div className="space-y-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
            <label htmlFor="vp-pair-url" className="block text-[13px] font-semibold text-[var(--vp-muted)]">
              Direct Pairing URL ({isPrivateHost ? 'Same Wi-Fi or Phone Hotspot' : 'Any Phone / Tablet Worldwide'})
            </label>
            <div className="flex gap-1.5">
              <input
                id="vp-pair-url"
                type="text"
                readOnly
                value={pairUrl}
                className="vp-num flex-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-2 text-[13px] text-[var(--alnas-cyan-strong)]"
              />
              <button
                type="button"
                onClick={copyLink}
                aria-label="Copy pairing URL"
                className="flex min-h-[38px] min-w-[40px] cursor-pointer items-center justify-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-[var(--alnas-emerald)]" aria-hidden="true" />
                    <span className="text-[var(--alnas-emerald)]">Copied</span>
                  </>
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <a
                href={`?mode=monitor&room=${roomCode}`}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[36px] items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[12.5px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
              >
                Open Monitor Tab ↗
              </a>
              <a
                href={`?mode=ventilator&room=${roomCode}`}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[36px] items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[12.5px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
              >
                Open Dräger Tab ↗
              </a>
              <a
                href={`?mode=dual_icu&room=${roomCode}`}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[36px] items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[12.5px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
              >
                Open Dual ICU Tab ↗
              </a>
              <a
                href={`?mode=controller&room=${roomCode}`}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[36px] items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] text-[12.5px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
              >
                Open Remote Tab ↗
              </a>
            </div>
          </div>

          <div className="rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3">
            <label htmlFor="vp-room-code" className="mb-1.5 block text-[13px] font-semibold text-[var(--vp-muted)]">
              Switch or Join Room Code
            </label>
            <div className="flex gap-2">
              <input
                id="vp-room-code"
                type="text"
                value={joinInput}
                maxLength={8}
                onChange={(e) => setJoinInput(sanitizeRoom(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && sanitizeRoom(joinInput)) {
                    onChangeRoomCode(sanitizeRoom(joinInput));
                  }
                }}
                className="vp-num flex-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-surface)] px-2.5 py-1.5 text-sm font-bold text-[var(--vp-text)] uppercase"
              />
              <button
                type="button"
                onClick={() => {
                  const clean = sanitizeRoom(joinInput);
                  if (clean) onChangeRoomCode(clean);
                }}
                className="min-h-[38px] cursor-pointer rounded-md bg-[#0076a3] px-4 text-[13px] font-bold text-white hover:bg-[#005d82]"
              >
                Join Room
              </button>
              <button
                type="button"
                onClick={() => {
                  const fresh = generateRoomCode();
                  setJoinInput(fresh);
                  onChangeRoomCode(fresh);
                }}
                title="Generate a fresh random room code"
                className="flex min-h-[38px] cursor-pointer items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2.5 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New</span>
              </button>
            </div>
          </div>

          <div className="rounded-md border border-[var(--alnas-cyan)]/40 bg-[var(--vp-active-bg)] p-3 text-[13px] leading-relaxed text-[var(--vp-text)]">
            <div className="mb-1 flex items-center gap-1.5 font-bold text-[var(--alnas-cyan-strong)]">
              <Info className="h-4 w-4 shrink-0" />
              {isPrivateHost
                ? 'Zero-Internet Offline Pairing (Hotspot & Classroom Mode)'
                : 'Live Cloud Classroom Sync (Any Phone, Tablet, or Projector)'}
            </div>
            <p className="text-[var(--vp-muted)]">
              {isPrivateHost ? (
                <>
                  Connect both devices to the same Wi-Fi or your phone&apos;s{' '}
                  <strong className="text-[var(--vp-text)]">Personal Hotspot</strong> (zero mobile data required,
                  supports Android, iPhone, and up to 50 student monitors). Active LAN IP:{' '}
                  <code className="vp-num text-[var(--alnas-cyan-strong)]">
                    {networkInfo?.primaryIp || 'localhost'}
                  </code>
                  .
                </>
              ) : (
                <>
                  Each instructor gets an isolated 4-character room code (currently{' '}
                  <code className="vp-num text-[var(--alnas-cyan-strong)]">{roomCode}</code>). Multiple doctors
                  and up to 50 student monitors can run simultaneously on{' '}
                  <code className="vp-num text-[var(--alnas-cyan-strong)]">{hostname}</code> with zero
                  interference.
                </>
              )}
            </p>
          </div>
        </div>
      </div>
    </ClinicalDialog>
  );
};
