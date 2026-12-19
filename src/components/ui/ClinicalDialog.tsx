/**
 * Native HTML5 <dialog> Modal Primitive following Modern Web Guidance:
 * - Keeps <dialog> mounted so dialog.close() natively restores keyboard focus to the trigger.
 * - Uses dialog.showModal() for native top-layer, inert background, focus trap, Esc, and closedby="any".
 * - Uses semantic <h2> heading + aria-describedby subtitle + print-safe chrome classes.
 */
import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface ClinicalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  headerActions?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export const ClinicalDialog: React.FC<ClinicalDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  headerActions,
  maxWidthClass = 'w-[min(1000px,96dvw)]',
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleNativeClose = () => {
      dialog.returnValue = '';
      onCloseRef.current();
    };
    dialog.addEventListener('close', handleNativeClose);

    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype;
    let pressedOutside = false;

    const isOutsideBounds = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutsideBounds(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutsideBounds(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={`vp-dialog ${maxWidthClass} max-h-[92svh]`}
    >
      {open && (
        <>
          <div className="vp-print-hide grid h-[3px] w-full shrink-0 grid-cols-10" aria-hidden="true">
            <span className="col-span-2 bg-[#E91C2D]" />
            <span className="col-span-2 bg-[#FA9E00]" />
            <span className="col-span-2 bg-[#8DC63F]" />
            <span className="col-span-2 bg-[#008FC1]" />
            <span className="col-span-2 bg-[#582D83]" />
          </div>

          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--vp-border)] bg-[var(--vp-surface-alt)] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
              <div className="min-w-0">
                <h2 id={titleId} className="truncate text-[15px] font-bold text-[var(--vp-text)]">
                  {title}
                </h2>
                {subtitle && (
                  <p id={subtitleId} className="truncate text-[13px] text-[var(--vp-muted)]">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="vp-print-hide flex flex-wrap items-center gap-2">
              {headerActions}
              <form method="dialog">
                <button
                  type="submit"
                  aria-label={`Close ${title}`}
                  className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)] transition hover:border-[var(--alnas-cyan)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--vp-surface)] text-[var(--vp-text)]">
            {children}
          </div>
        </>
      )}
    </dialog>
  );
};
