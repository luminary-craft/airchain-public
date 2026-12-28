/**
 * Tests for main-process console capture.
 *
 * WHY this exists: the main process makes 275+ console.* calls (ftp-poller 42,
 * watcher 47, profile-engine 54) and electron-log only ever wrote what went
 * through `logger`. None of it reached main.log, so an ingest failure on an
 * unattended machine left no trace. Routing console through electron-log fixes
 * every call site at once — but only if it is done without destroying the
 * originals, which the console transport still needs to actually print.
 */
import { describe, it, expect, vi } from "vitest";
import { captureConsole, type LogFunctions } from "../main/utils/captureConsole";

/** Minimal console stand-in so tests never touch the real one. */
const makeConsole = () => ({
  log: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
});

const makeFunctions = (): LogFunctions => ({
  log: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
});

describe("captureConsole", () => {
  it("routes each console method to the matching log function", () => {
    const target = makeConsole();
    const fns = makeFunctions();

    captureConsole(target, fns);

    target.log("a");
    target.error("b");
    target.warn("c");
    target.info("d");
    target.debug("e");

    expect(fns.log).toHaveBeenCalledWith("a");
    expect(fns.error).toHaveBeenCalledWith("b");
    expect(fns.warn).toHaveBeenCalledWith("c");
    expect(fns.info).toHaveBeenCalledWith("d");
    expect(fns.debug).toHaveBeenCalledWith("e");
  });

  it("forwards every argument, not just the first", () => {
    const target = makeConsole();
    const fns = makeFunctions();
    captureConsole(target, fns);

    target.log("[FtpPoller] Found files", 3, { profile: "TTA" });

    expect(fns.log).toHaveBeenCalledWith("[FtpPoller] Found files", 3, { profile: "TTA" });
  });

  it("restores the original methods", () => {
    const target = makeConsole();
    const original = target.log;
    const fns = makeFunctions();

    const restore = captureConsole(target, fns);
    expect(target.log).not.toBe(original);

    restore();
    expect(target.log).toBe(original);
  });

  it("is idempotent — a second capture must not strand the originals", () => {
    // WHY this matters: if the second call captured the ALREADY-patched
    // methods as the "originals", restore() would reinstate a patched
    // function and the real console would be lost for the process lifetime.
    const target = makeConsole();
    const original = target.log;
    const fns = makeFunctions();

    captureConsole(target, fns);
    const restore = captureConsole(target, fns);
    restore();

    expect(target.log).toBe(original);
  });

  it("leaves console methods that have no matching log function alone", () => {
    const target = makeConsole();
    const original = target.debug;
    const partial = { log: vi.fn(), error: vi.fn() } as unknown as LogFunctions;

    captureConsole(target, partial);

    expect(target.debug).toBe(original);
    expect(target.log).not.toBe(original);
  });

  it("does not throw when the log functions object is empty", () => {
    const target = makeConsole();
    const original = target.log;

    expect(() => captureConsole(target, {} as LogFunctions)).not.toThrow();
    expect(target.log).toBe(original);
  });
});
