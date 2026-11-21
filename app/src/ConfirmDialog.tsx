/**
 * In-app confirmation dialog (FEAT-UX-06 / Batch G4).
 *
 * The desktop build must never block the renderer thread with a native
 * native confirm: it looks foreign on Windows/Linux, cannot be styled and
 * freezes every animation while it is open.  This module provides both a
 * declarative component and a Promise-based hook:
 *
 * ```tsx
 * const ok = await askConfirm({ title: "删除目录", description: "…", danger: true });
 * if (!ok) return;
 * ```
 *
 * `useConfirm()` works even when a component is rendered in isolation (unit
 * tests, storybook-like previews) by mounting a one-off dialog through its own
 * React root.  It never falls back to native confirm and never throws.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { AlertTriangle, X } from "lucide-react";

export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** Optional short hint rendered under the description. */
  hint?: string;
};

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export type ConfirmDialogProps = ConfirmOptions & {
  open: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Styled confirmation card.  Mirrors the PaperQuay
 * `LibraryConfirmDialog`: warning badge, title + close button, body text and a
 * right aligned action row where a destructive action is coloured red.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  hint,
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  // Focus lands on the safe action for a destructive dialog, on the primary
  // action otherwise, so a stray `Enter` can never delete something.
  useEffect(() => {
    if (!open) return;
    const target = danger ? cancelRef.current : confirmRef.current;
    target?.focus();
  }, [open, danger]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busy) onCancel();
        return;
      }
      if (event.key === "Enter" && !danger && !busy) {
        event.preventDefault();
        onConfirm();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, danger, busy, onCancel, onConfirm]);

  if (!open) return null;

  return (
    <div
      className="confirm-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={description ? "confirm-description" : undefined}
      >
        <div className="confirm-head">
          <span className={danger ? "confirm-icon danger" : "confirm-icon"} aria-hidden="true">
            <AlertTriangle size={19} strokeWidth={1.9} />
          </span>
          <div className="confirm-body">
            <div className="confirm-title-row">
              <h2 id="confirm-title" className="confirm-title">
                {title}
              </h2>
              <button
                type="button"
                className="btn tiny confirm-close"
                aria-label="关闭确认对话框"
                onClick={onCancel}
                disabled={busy}
              >
                <X size={14} />
              </button>
            </div>
            {description ? (
              <p id="confirm-description" className="confirm-description">
                {description}
              </p>
            ) : null}
            {hint ? <p className="confirm-hint">{hint}</p> : null}
          </div>
        </div>
        <div className="confirm-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn"
            onClick={onCancel}
            disabled={busy}
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={danger ? "btn danger" : "btn primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "处理中…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const ConfirmContext = createContext<ConfirmFn | null>(null);

type PendingConfirm = { options: ConfirmOptions; resolve: (value: boolean) => void };

/** Renders one dialog at a time and resolves the waiting Promise. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const pendingRef = useRef<PendingConfirm | null>(null);

  const settle = useCallback((value: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(value);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    // A second request replaces the first: the earlier promise resolves to
    // `false` instead of leaking a dialog nobody can ever answer.
    pendingRef.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      pendingRef.current = { options, resolve };
      setPending({ options, resolve });
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={pending !== null}
        {...(pending?.options ?? { title: "" })}
        onCancel={() => settle(false)}
        onConfirm={() => settle(true)}
      />
    </ConfirmContext.Provider>
  );
}

/**
 * Mount a throw-away dialog when no `<ConfirmProvider>` is in the tree.
 *
 * Used by isolated component tests; the dialog still renders through React and
 * still resolves the promise, so behaviour is identical to the provider path.
 */
function confirmWithoutProvider(options: ConfirmOptions): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  const host = document.createElement("div");
  host.dataset.confirmFallback = "true";
  document.body.appendChild(host);
  const root = createRoot(host);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
      // Unmount on a microtask so React can finish the click/bubbling cycle.
      void Promise.resolve().then(() => {
        root.unmount();
        host.remove();
      });
    };
    root.render(
      <ConfirmDialog
        open
        {...options}
        onCancel={() => finish(false)}
        onConfirm={() => finish(true)}
      />,
    );
  });
}

/** Promise-based confirmation. Safe outside a provider. */
export function useConfirm(): ConfirmFn {
  const fromProvider = useContext(ConfirmContext);
  return useCallback<ConfirmFn>(
    (options) => (fromProvider ? fromProvider(options) : confirmWithoutProvider(options)),
    [fromProvider],
  );
}
