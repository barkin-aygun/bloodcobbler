import { useEffect, useRef, useState } from "react";

/**
 * A button that asks before it acts.
 *
 * Most of what a coach does here is irreversible in a way an undo cannot fix:
 * firing a player destroys a career's worth of SPP and skills, hiring spends
 * gold that only comes back over several games, committing a result develops two
 * rosters at once. Those all deserve a beat between the click and the deed.
 *
 * It works inside an existing `<Form>`: the trigger is a plain button, and
 * confirming calls `requestSubmit()` on the form it belongs to, so the form's
 * method, action and hidden `intent` fields carry through untouched. Pass
 * `onConfirm` instead when there is no form to submit.
 */
export function ConfirmButton({
  label,
  title,
  body,
  confirmLabel,
  tone = "default",
  className,
  disabled,
  hint,
  onConfirm,
}: {
  /** Text on the trigger button. */
  label: React.ReactNode;
  /** The question, e.g. "Fire Grimgutz?" */
  title: string;
  /** What actually happens, in plain words — especially what cannot be undone. */
  body: React.ReactNode;
  /** Text on the button that goes through with it. */
  confirmLabel: string;
  /** `danger` for destructive acts (firing, disputing, deleting). */
  tone?: "default" | "danger";
  className?: string;
  disabled?: boolean;
  /** Native tooltip on the trigger (e.g. why it is disabled). */
  hint?: string;
  /** Called instead of submitting a form, when there is no form. */
  onConfirm?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  function go() {
    setOpen(false);
    if (onConfirm) {
      onConfirm();
      return;
    }
    // Submit the form this button belongs to, preserving its intent fields.
    triggerRef.current?.form?.requestSubmit();
  }

  const confirmClass =
    tone === "danger"
      ? "rounded bg-blood px-4 py-1.5 text-sm font-semibold text-parchment hover:bg-blood-bright"
      : "rounded bg-gold px-4 py-1.5 text-sm font-semibold text-pitch hover:bg-gold/90";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={hint}
        onClick={() => setOpen(true)}
        className={className}
      >
        {label}
      </button>

      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === dialogRef.current) setOpen(false);
        }}
        className="m-auto w-[min(92vw,26rem)] rounded-xl border border-line bg-surface p-0 text-parchment backdrop:bg-pitch/70 backdrop:backdrop-blur-sm"
      >
        <div className="p-5">
          <h2
            className={`font-display text-lg uppercase leading-tight ${
              tone === "danger" ? "text-blood-bright" : "text-gold"
            }`}
          >
            {title}
          </h2>
          <div className="mt-2 text-sm text-muted">{body}</div>
          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded border border-line px-3 py-1.5 text-sm hover:border-gold hover:text-gold"
            >
              Cancel
            </button>
            <button type="button" onClick={go} className={confirmClass} autoFocus>
              {confirmLabel}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
