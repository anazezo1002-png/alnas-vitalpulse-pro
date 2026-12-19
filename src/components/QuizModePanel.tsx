/**
 * Non-modal Blind OSCE Arrhythmia Quiz Panel (Adaptive Day & Night; keeps live ECG visible).
 * Features Fisher-Yates non-repeating 40-rhythm deck, clinical category filters, 12-Lead peek,
 * Escape close, score reset, and mobile-safe scroll containment.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileSpreadsheet,
  GraduationCap,
  RefreshCw,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import type { RhythmCategory, RhythmId } from '../types/monitor';
import { RHYTHMS, RHYTHM_MAP } from '../engine/rhythms';

type QuizFilter = 'all' | 'acls' | 'blocks' | 'paced' | 'ischemia_elec';

interface QuizModePanelProps {
  currentRhythm: RhythmId;
  onStartBlindRhythm: (rhythm: RhythmId) => void;
  onOpen12Lead?: () => void;
  onExitQuiz: () => void;
}

const ACLS_CORE: Set<RhythmId> = new Set([
  'nsr',
  'sinus_brady',
  'sinus_tachy',
  'afib',
  'aflutter',
  'svt',
  'jet',
  'avb_2_m1',
  'avb_2_m2',
  'avb_3',
  'vtach_mono',
  'vtach_poly',
  'torsades',
  'vfib_coarse',
  'vfib_fine',
  'asystole',
  'pea',
  'stemi',
]);

function getPoolForFilter(filter: QuizFilter): RhythmId[] {
  if (filter === 'all') return RHYTHMS.map((r) => r.id);
  if (filter === 'acls') return RHYTHMS.filter((r) => ACLS_CORE.has(r.id)).map((r) => r.id);
  return RHYTHMS.filter((r) => r.category === (filter as RhythmCategory)).map((r) => r.id);
}

function fisherYates<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickChoices(target: RhythmId, pool: RhythmId[]): RhythmId[] {
  const targetCat = RHYTHM_MAP[target]?.category;
  const sameCat = pool.filter((id) => id !== target && RHYTHM_MAP[id]?.category === targetCat);
  const others = RHYTHMS.map((r) => r.id).filter((id) => id !== target && !sameCat.includes(id));
  const distractors = [...fisherYates(sameCat).slice(0, 2), ...fisherYates(others)].slice(0, 3);
  return fisherYates([target, ...distractors]);
}

export const QuizModePanel: React.FC<QuizModePanelProps> = ({
  currentRhythm,
  onStartBlindRhythm,
  onOpen12Lead,
  onExitQuiz,
}) => {
  const [filter, setFilter] = useState<QuizFilter>('all');
  const [target, setTarget] = useState<RhythmId>(currentRhythm);
  const [selected, setSelected] = useState<RhythmId | null>(null);
  const [score, setScore] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const deckRef = useRef<RhythmId[]>([]);
  const initStartedRef = useRef(false);

  const pool = useMemo(() => getPoolForFilter(filter), [filter]);

  const drawNextFromDeck = useCallback(
    (activePool: RhythmId[], avoidId?: RhythmId): RhythmId => {
      if (deckRef.current.length === 0) {
        const fresh = fisherYates(activePool.filter((id) => id !== avoidId));
        deckRef.current = fresh.length > 0 ? fresh : fisherYates(activePool);
      }
      return deckRef.current.pop() || activePool[0] || 'svt';
    },
    []
  );

  // Immediately deal a non-NSR blind rhythm when Quiz opens on default NSR
  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;
    if (currentRhythm === 'nsr') {
      const next = drawNextFromDeck(pool.filter((id) => id !== 'nsr'), 'nsr');
      setTarget(next);
      setSelected(null);
      onStartBlindRhythm(next);
    }
  }, [currentRhythm, drawNextFromDeck, onStartBlindRhythm, pool]);

  useEffect(() => {
    if (currentRhythm !== target) {
      setTarget(currentRhythm);
      setSelected(null);
    }
  }, [currentRhythm, target]);

  // Escape exits Blind OSCE Quiz cleanly (unless a modal <dialog> is on top)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        onExitQuiz();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExitQuiz]);

  const choices = useMemo(() => pickChoices(target, pool), [target, pool]);
  const info = RHYTHM_MAP[target];

  const loadNextQuestion = (overridePool?: RhythmId[]) => {
    const activePool = overridePool ?? pool;
    const next = drawNextFromDeck(activePool, target);
    setTarget(next);
    setSelected(null);
    onStartBlindRhythm(next);
  };

  const handleChangeFilter = (nextFilter: QuizFilter) => {
    setFilter(nextFilter);
    const nextPool = getPoolForFilter(nextFilter);
    deckRef.current = [];
    loadNextQuestion(nextPool);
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
      className="vp-overlay-panel vp-print-hide fixed right-3 bottom-16 z-40 max-h-[calc(100svh-5.5rem)] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-lg border border-[var(--alnas-cyan)] bg-[var(--vp-surface)] p-4 md:bottom-3"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <GraduationCap className="h-5 w-5 shrink-0 text-[var(--alnas-cyan)]" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-bold text-[var(--vp-text)]">
              Blind OSCE Arrhythmia Challenge
            </h2>
            <p className="vp-num text-[12.5px] text-[var(--vp-muted)]">
              Score: {score} / {attempts} · Read live monitor trace
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onOpen12Lead && (
            <button
              type="button"
              onClick={onOpen12Lead}
              title="Inspect blind 12-Lead ECG strip"
              aria-label="Peek 12-Lead ECG"
              className="flex min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] px-2 text-[12px] font-bold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>12L</span>
            </button>
          )}
          {attempts > 0 && (
            <button
              type="button"
              onClick={() => {
                setScore(0);
                setAttempts(0);
              }}
              title="Reset OSCE score"
              aria-label="Reset OSCE score"
              className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onExitQuiz}
            aria-label="Exit OSCE quiz"
            className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[var(--vp-text)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Clinical Exam Category Filter */}
      <div className="mb-2.5 flex flex-wrap gap-1" role="group" aria-label="OSCE rhythm pool">
        {(
          [
            { id: 'all', label: 'All 40' },
            { id: 'acls', label: 'ACLS Core' },
            { id: 'blocks', label: 'AV Blocks' },
            { id: 'paced', label: 'Pacemaker' },
            { id: 'ischemia_elec', label: 'Ischemia / K⁺' },
          ] as { id: QuizFilter; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={filter === tab.id}
            onClick={() => handleChangeFilter(tab.id)}
            className={`min-h-[28px] cursor-pointer rounded border px-2 text-[11.5px] font-bold transition ${
              filter === tab.id
                ? 'border-[var(--alnas-cyan)] bg-[var(--vp-active-bg)] text-[var(--alnas-cyan-strong)]'
                : 'border-[var(--vp-border)] bg-[var(--vp-ground)] text-[var(--vp-muted)] hover:text-[var(--vp-text)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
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
              className={`flex min-h-[42px] cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-left text-[13px] font-semibold transition ${cls}`}
            >
              <span>{item.name}</span>
              {selected && isCorrect && <CheckCircle2 className="h-4 w-4 text-[var(--alnas-emerald)]" aria-hidden="true" />}
              {selected && isPicked && !isCorrect && <XCircle className="h-4 w-4 text-[var(--alnas-heart)]" aria-hidden="true" />}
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
            onClick={() => loadNextQuestion()}
            className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#0076a3] text-[13px] font-bold text-white hover:bg-[#005d82]"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Next Random Rhythm
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => loadNextQuestion()}
          className="mt-2.5 flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--vp-border)] bg-[var(--vp-raised)] text-[13px] font-semibold text-[var(--vp-text)] hover:border-[var(--alnas-cyan)]"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Load Random Blind Rhythm
        </button>
      )}
    </aside>
  );
};
