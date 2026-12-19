/** Top-level React Error Boundary preventing blank-screen crashes in live lecture/simulation halls. */
import React from 'react';
import { BRANDING } from '../config/branding';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ClinicalErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    // Keep lightweight console diagnostic without leaking clinical or room secrets
    console.error('[VitalPulse ClinicalErrorBoundary]', error);
  }

  private handleSoftRecover = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleHardReset = () => {
    try {
      const url = new URL(window.location.href);
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        role="alert"
        className="flex min-h-dvh w-full items-center justify-center bg-[var(--vp-bg)] p-6 text-[var(--vp-text)]"
      >
        <div className="w-full max-w-md rounded-2xl border border-[var(--vp-border)] bg-[var(--vp-surface)] p-6 shadow-xl">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-[var(--vp-danger-bg)] px-3 py-1 text-xs font-bold text-[var(--vp-danger)]">
            <span>Monitor Recovery Guard</span>
          </div>
          <h1 className="text-lg font-bold text-[var(--vp-text)]">{BRANDING.fullTitle}</h1>
          <p className="mt-2 text-sm text-[var(--vp-text-muted)]">
            A rendering fault was safely intercepted so your simulation session can recover without losing the room link.
          </p>
          {this.state.errorMessage && (
            <pre className="mt-3 max-h-28 overflow-auto rounded-lg border border-[var(--vp-border)] bg-[var(--vp-surface-alt)] p-2.5 font-mono text-xs text-[var(--vp-text-muted)]">
              {this.state.errorMessage}
            </pre>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.handleSoftRecover}
              className="rounded-lg bg-[var(--alnas-cyan)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--alnas-cyan-strong)]"
            >
              Recover Monitor
            </button>
            <button
              type="button"
              onClick={this.handleHardReset}
              className="rounded-lg border border-[var(--vp-border)] bg-[var(--vp-surface-alt)] px-4 py-2 text-xs font-bold text-[var(--vp-text)] hover:bg-[var(--vp-surface)]"
            >
              Reload Session
            </button>
          </div>
        </div>
      </main>
    );
  }
}
