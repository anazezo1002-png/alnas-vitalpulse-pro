/**
 * Non-modal Blind OSCE Arrhythmia Quiz Panel (Adaptive Day & Night; keeps live ECG visible).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, GraduationCap, RefreshCw, X, XCircle } from 'lucide-react';
import type { RhythmId } from '../types/monitor';
import { RHYTHMS, RHYTHM_MAP } from '../engine/rhythms';

interface QuizModePanelProps {
  currentRhythm: RhythmId;
  onStartBlindRhythm: (rhythm: RhythmId) => void;
  onExitQuiz: () => void;
}

function pickChoices(target: RhythmId): RhythmId[] {
  const pool = RHYTHMS.map((r) => r.id).filter((id) => id !== target);
  const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, 3);
  return [target, ...shuffled].sort(() => Math.random() - 0.5);
}

export const QuizModePanel: React.FC<QuizModePanelProps> = ({
  currentRhythm,
  onStartBlindRhythm,
  onExitQuiz,
}) => {
  const [target, setTarget] = useState<RhythmId>(currentRhythm);
  const [selected, setSelected] = useState<RhythmId | null>(null);
  const [score, setScore] = useState(0);
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (currentRhythm !== target) {
      setTarget(currentRhythm);
      setSelected(null);
    }
  }, [currentRhythm, target]);

  const choices = useMemo(() => pickChoices(target), [target]);
  const info = RHYTHM_MAP[target];

  const loadNextQuestion = () => {
    const next = RHYTHMS[Math.floor(Math.random() * RHYTHMS.length)].id;
    setTarget(next);
    setSelected(null);
    onStartBlindRhythm(next);
  };

  const handleSelect = (choice: RhythmId) => {
    if (selected) return;
    setSelected(choice);
    setAttempts((a) => a + 1);
    if (choice === target) setScore((s) => s + 1);
  };

  return (
    <aside
      aria-label="Blind OSCE Arrhythmia Quiz"
      className="vp-overlay-panel fixed right-3 bottom-16 z-40 w-[calc(100%-1.5rem)] max-w-md rounded-lg border border-[var(--alnas-cyan)] bg-[var(--vp-surface)] p-4 md:bottom-3"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <GraduationCap className="h-5 w-5 text-[var(--alnas-cyan)]" />
          <div>
            <h2 className="text-[14px] font-bold text-[var(--vp-text)]">Blind OSCE Arrhythmia Challenge</h2>
            <p className="vp-num text-[13px] text-[var(--vp-muted)]">
              Score: {score} / {attempts} · Read live monitor trace
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onExitQuiz}
          aria-label="Exit OSCE quiz"
          className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-1.5">
        {choices.map((id) => {
          const item = RHYTHM_MAP[id];
          const isPicked = selected === id;
          const isCorrect = id === target;

          let cls = 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]';
          if (selected) {
            if (isCorrect) cls = 'border-[var(--alnas-emerald)] bg-[var(--vp-ok-bg)] text-[var(--vp-text)]';
            else if (isPicked) cls = 'border-[var(--alnas-heart)] bg-[var(--vp-danger-bg)] text-[var(--vp-text)]';
            else cls = 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)]';
          }

          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSelect(id)}
              className={`flex min-h-[44px] cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-left text-[13px] font-semibold transition ${cls}`}
            >
              <span>{item.name}</span>
              {selected && isCorrect && <CheckCircle2 className="h-4 w-4 text-[var(--alnas-emerald)]" />}
              {selected && isPicked && !isCorrect && <XCircle className="h-4 w-4 text-[var(--alnas-heart)]" />}
            </button>
          );
        })}
      </div>

      {selected ? (
        <div className="mt-3 space-y-2 rounded-md border border-[var(--vp-border)] bg-[var(--vp-ground)] p-3 text-[13px]">
          <div className="font-bold text-[var(--alnas-cyan-strong)]">Key ECG Findings:</div>
          <ul className="list-disc pl-4 text-[var(--vp-text)]">
            {info.keyEcgFeatures.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <div className="rounded border border-[var(--vp-warn-border)] bg-[var(--vp-warn-bg)] p-2 text-[var(--vp-text)]">
            <strong className="text-[var(--alnas-warm)]">Action:</strong> {info.firstLineAction}
          </div>
          <button
            type="button"
            onClick={loadNextQuestion}
            className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#0076a3] text-[13px] font-bold text-white hover:bg-[#008fc1]"
          >
            <RefreshCw className="h-4 w-4" /> Next Random Rhythm
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={loadNextQuestion}
          className="mt-2.5 flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[13px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
        >
          <RefreshCw className="h-4 w-4" /> Load Random Blind Rhythm
        </button>
      )}
    </aside>
  );
};
