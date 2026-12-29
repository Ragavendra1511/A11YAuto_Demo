import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ScreenReaderTrace } from '../types';

export function ScreenReaderPreview({ trace }: { trace: ScreenReaderTrace }) {
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [selectedStepNumber, setSelectedStepNumber] = useState<number>(
    trace.steps[0]?.stepNumber ?? 1
  );
  const [speaking, setSpeaking] = useState(false);

  const listButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const highlightBoxRef = useRef<HTMLDivElement>(null);

  const visibleSteps = useMemo(() => {
    if (!flaggedOnly) return trace.steps;
    return trace.steps.filter((s) => Boolean(s.flagReason));
  }, [trace.steps, flaggedOnly]);

  const activeIndex = useMemo(() => {
    const idx = visibleSteps.findIndex((s) => s.stepNumber === selectedStepNumber);
    return idx >= 0 ? idx : 0;
  }, [visibleSteps, selectedStepNumber]);

  const activeStep = visibleSteps[activeIndex] ?? null;
  const flaggedCount = useMemo(
    () => trace.steps.filter((s) => Boolean(s.flagReason)).length,
    [trace.steps]
  );

  useEffect(() => {
    if (highlightBoxRef.current) {
      highlightBoxRef.current.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'auto',
      });
    }
  }, [activeStep?.stepNumber]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleSpeak = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleListKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (visibleSteps.length === 0) return;
    let nextIdx = activeIndex;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      nextIdx = activeIndex < visibleSteps.length - 1 ? activeIndex + 1 : 0;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextIdx = activeIndex > 0 ? activeIndex - 1 : visibleSteps.length - 1;
    } else {
      return;
    }
    setSelectedStepNumber(visibleSteps[nextIdx].stepNumber);
    listButtonRefs.current[nextIdx]?.focus();
  };

  return (
    <div className="stack-16">
      <div className="alert alert-info" role="note">
        <strong>Simulated Screen Reader Preview ({trace.engine}):</strong> Shows linear reading
        order and spoken phrases{trace.truncated ? ' (capped at first 250 steps)' : ''}.{' '}
        {flaggedCount > 0
          ? `${flaggedCount} step(s) were flagged for potential announcement or reading-order review.`
          : 'No automated reading-order warnings were flagged.'}{' '}
        Always test with real NVDA, JAWS, or VoiceOver before certifying conformance.
      </div>

      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={flaggedOnly}
              onChange={(e) => setFlaggedOnly(e.target.checked)}
            />
            Show flagged steps only ({flaggedCount})
          </label>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={visibleSteps.length === 0}
            onClick={() => {
              const prevIdx = activeIndex <= 0 ? visibleSteps.length - 1 : activeIndex - 1;
              setSelectedStepNumber(visibleSteps[prevIdx].stepNumber);
            }}
          >
            &larr; Previous step
          </button>
          <span style={{ fontSize: 14, fontWeight: 600 }} aria-live="polite">
            {visibleSteps.length > 0
              ? `Step ${activeIndex + 1} of ${visibleSteps.length}`
              : '0 steps'}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={visibleSteps.length === 0}
            onClick={() => {
              const nextIdx = activeIndex >= visibleSteps.length - 1 ? 0 : activeIndex + 1;
              setSelectedStepNumber(visibleSteps[nextIdx].stepNumber);
            }}
          >
            Next step &rarr;
          </button>
        </div>
      </div>

      {visibleSteps.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>No flagged screen reader steps in this trace.</p>
        </div>
      ) : (
        <div className="results-split">
          <div className="rule-list-panel">
            <div className="rule-list-header" id="sr-steps-label">
              Reading order ({visibleSteps.length} steps)
            </div>
            <ul
              role="listbox"
              aria-labelledby="sr-steps-label"
              className="rule-listbox"
              onKeyDown={handleListKeyDown}
            >
              {visibleSteps.map((step, idx) => {
                const isSelected = activeStep?.stepNumber === step.stepNumber;
                return (
                  <li key={step.stepNumber} role="presentation">
                    <button
                      ref={(el) => {
                        listButtonRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className="rule-list-item-btn"
                      onClick={() => setSelectedStepNumber(step.stepNumber)}
                    >
                      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%' }}>
                        <span style={{ fontWeight: 600, fontSize: 14 }}>
                          #{step.stepNumber} · {step.phrase || '(silent)'}
                        </span>
                      </span>
                      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {step.tag && <span className="status-badge">&lt;{step.tag}&gt;</span>}
                        {step.role && <span className="status-badge">role={step.role}</span>}
                        {step.flagReason && (
                          <span className="status-badge status-failed">Potential issue</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {activeStep && (
            <section className="detail-panel stack-16" aria-label="Selected screen reader step">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 18 }}>
                    Step #{activeStep.stepNumber}: &ldquo;{activeStep.phrase || '(no announcement)'}&rdquo;
                  </h2>
                  <p className="field-hint" style={{ margin: '4px 0 0' }}>
                    {activeStep.selector ? (
                      <>
                        Selector: <code>{activeStep.selector}</code>
                      </>
                    ) : (
                      'Document container'
                    )}
                  </p>
                </div>

                {'speechSynthesis' in window && activeStep.phrase && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleSpeak(activeStep.phrase)}
                  >
                    {speaking ? 'Stop audio' : 'Speak phrase'}
                  </button>
                )}
              </div>

              {activeStep.flagReason && (
                <div className="alert alert-warning" role="alert">
                  <strong>Potential issue:</strong> {activeStep.flagReason}
                </div>
              )}

              {trace.previewImageUrl && (
                <div
                  ref={previewContainerRef}
                  style={{
                    maxHeight: '68vh',
                    overflow: 'auto',
                    border: '1px solid var(--border-card)',
                    borderRadius: 'var(--radius)',
                    background: '#FFFFFF',
                  }}
                >
                  <div style={{ position: 'relative', width: '100%' }}>
                    <img
                      src={trace.previewImageUrl}
                      alt={`Page preview highlighting screen reader step #${activeStep.stepNumber}: ${activeStep.phrase}`}
                      style={{ display: 'block', width: '100%', height: 'auto' }}
                    />
                    {activeStep.box && (
                      <div
                        ref={highlightBoxRef}
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: `${(activeStep.box.x / trace.previewWidth) * 100}%`,
                          top: `${(activeStep.box.y / trace.previewHeight) * 100}%`,
                          width: `${(activeStep.box.width / trace.previewWidth) * 100}%`,
                          height: `${(activeStep.box.height / trace.previewHeight) * 100}%`,
                          border: `3px solid ${activeStep.flagReason ? '#B91C1C' : '#1D4ED8'}`,
                          outline: '2px solid #FFFFFF',
                          boxShadow: '0 0 0 2px #FFFFFF',
                          backgroundColor: activeStep.flagReason
                            ? 'rgba(185, 28, 28, 0.14)'
                            : 'rgba(29, 78, 216, 0.14)',
                          borderRadius: 3,
                          pointerEvents: 'none',
                        }}
                      >
                        <span
                          style={{
                            position: 'absolute',
                            top: activeStep.box.y < 30 ? 2 : -26,
                            left: 0,
                            background: activeStep.flagReason ? '#B91C1C' : '#1D4ED8',
                            color: '#FFFFFF',
                            border: '2px solid #FFFFFF',
                            borderRadius: 4,
                            padding: '1px 7px',
                            fontSize: 12,
                            fontWeight: 700,
                            lineHeight: 1.3,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          #{activeStep.stepNumber}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeStep.htmlSnippet && (
                <div className="stack-8">
                  <strong style={{ fontSize: 14 }}>Element HTML</strong>
                  <pre className="code-block">
                    <code>{activeStep.htmlSnippet}</code>
                  </pre>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
