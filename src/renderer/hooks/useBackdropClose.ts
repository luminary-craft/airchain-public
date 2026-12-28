/**
 * Backdrop-click closing that survives a text selection dragged out of the modal.
 *
 * WHY this exists: the obvious implementation is `<div overlay onClick={onClose}>`
 * with `stopPropagation` on the card. That breaks the moment a user selects text
 * inside the modal and releases the mouse outside it — the browser fires `click`
 * on the nearest COMMON ancestor of mousedown and mouseup, which is the overlay
 * itself. The card's stopPropagation never runs, because the click never passes
 * through the card. The modal closes and the user loses whatever they were doing.
 *
 * Highlighting a path or a log line and letting go slightly outside the dialog is
 * an ordinary thing to do, so this was reachable in normal use.
 *
 * The fix: only close when the gesture BEGAN on the backdrop as well as ending
 * there. A press that started inside the modal is never a dismissal, wherever it
 * happens to end.
 */
import { useRef } from "react";
import type React from "react";

export interface BackdropHandlers {
  onMouseDown: (e: React.MouseEvent) => void;
  onClick: (e: React.MouseEvent) => void;
}

/**
 * Returns props to spread onto a modal's overlay element.
 *
 * The card inside no longer needs `stopPropagation` — a click on the card has
 * `target !== currentTarget` at the overlay, so it is ignored either way — but
 * leaving an existing stopPropagation in place is harmless.
 *
 * @param onClose - called only for a genuine backdrop click
 */
export function useBackdropClose(onClose: () => void): BackdropHandlers {
  // WHY a ref and not state: this must not trigger a re-render, and the value is
  // read within the same gesture it is written.
  const pressedOnBackdrop = useRef(false);

  return {
    onMouseDown: (e) => {
      pressedOnBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e) => {
      // e.currentTarget is the overlay; e.target is the deepest element the
      // click resolved to. Equal means the click genuinely landed on the backdrop.
      const releasedOnBackdrop = e.target === e.currentTarget;
      const shouldClose = pressedOnBackdrop.current && releasedOnBackdrop;

      // Reset before closing so a reopened modal never inherits stale state.
      pressedOnBackdrop.current = false;

      if (shouldClose) onClose();
    },
  };
}
