import { useEffect, useRef } from 'react';

interface ScreenshotModalProps {
  src: string;
  alt: string;
  title: string;
  onClose: () => void;
}

export function ScreenshotModal({ src, alt, title, onClose }: ScreenshotModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-screenshot-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel stack-16">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <h2 id="modal-screenshot-title" style={{ margin: 0, fontSize: 18 }}>
            {title}
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
          >
            Close
          </button>
        </div>
        <img src={src} alt={alt} />
        <p className="field-hint" style={{ margin: 0 }}>
          {alt}
        </p>
      </div>
    </div>
  );
}
