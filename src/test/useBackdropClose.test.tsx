/**
 * Regression tests for backdrop-click dismissal.
 *
 * THE BUG: selecting text inside a modal and releasing the mouse outside it
 * closed the modal. The browser fires `click` on the nearest common ancestor of
 * mousedown and mouseup — the overlay — so the card's stopPropagation never runs
 * and the overlay's onClick treats it as a dismissal. Reported against Weather
 * settings; the same pattern was in DayDetailsModal and FtpBrowserModal.
 *
 * These drive real DOM events rather than asserting on a mock, because the whole
 * defect lives in which element the events resolve to.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useBackdropClose } from "../renderer/hooks/useBackdropClose";

/** Minimal modal wired the way the real ones are. */
const Modal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const backdrop = useBackdropClose(onClose);
  return (
    <div data-testid="overlay" {...backdrop}>
      <div data-testid="card">
        <p data-testid="text">selectable text</p>
      </div>
    </div>
  );
};

describe("useBackdropClose", () => {
  it("closes on a genuine backdrop click", () => {
    const onClose = vi.fn();
    render(<Modal onClose={onClose} />);
    const overlay = screen.getByTestId("overlay");

    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does NOT close when a drag starts inside and ends on the backdrop", () => {
    // The reported bug: highlight text, release outside, modal vanishes.
    // The click resolves to the overlay, so target === currentTarget and the
    // naive implementation closes. Only the mousedown origin distinguishes it.
    const onClose = vi.fn();
    render(<Modal onClose={onClose} />);
    const overlay = screen.getByTestId("overlay");

    fireEvent.mouseDown(screen.getByTestId("text"));
    fireEvent.click(overlay);

    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not close on a click inside the modal", () => {
    const onClose = vi.fn();
    render(<Modal onClose={onClose} />);

    fireEvent.mouseDown(screen.getByTestId("card"));
    fireEvent.click(screen.getByTestId("card"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("recovers after a blocked gesture — the next real backdrop click still closes", () => {
    // Guards against the ref latching false and wedging dismissal permanently.
    const onClose = vi.fn();
    render(<Modal onClose={onClose} />);
    const overlay = screen.getByTestId("overlay");

    fireEvent.mouseDown(screen.getByTestId("text"));
    fireEvent.click(overlay);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close on a click with no preceding mousedown", () => {
    // e.g. a click synthesised by assistive tech or a stray programmatic event.
    const onClose = vi.fn();
    render(<Modal onClose={onClose} />);

    fireEvent.click(screen.getByTestId("overlay"));

    expect(onClose).not.toHaveBeenCalled();
  });
});
