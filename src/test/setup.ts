/**
 * Test Setup - Global test configuration
 *
 * Configures testing environment, matchers, and mocks.
 */
import "@testing-library/jest-dom";
import { expect, afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// Cleanup after each test
afterEach(() => {
    cleanup();
});

// Mock window.bridgeApi for renderer tests
global.window = global.window || {};
(global.window as any).bridgeApi = {
    // Profile operations
    getProfiles: vi.fn(),
    getProfile: vi.fn(),
    createProfile: vi.fn(),
    updateProfile: vi.fn(),
    deleteProfile: vi.fn(),

    // Job operations
    getJobs: vi.fn(),
    getRecentJobs: vi.fn(),
    pruneJobsOlderThanDays: vi.fn(),
    exportJobsCsv: vi.fn(),
    getJobTimeline: vi.fn(),

    // Engine operations
    getEngineStatus: vi.fn(),
    startEngine: vi.fn(),
    stopEngine: vi.fn(),
    pauseEngine: vi.fn(),
    resumeEngine: vi.fn(),
    triggerScan: vi.fn(),
    triggerPoll: vi.fn(),

    // Dialog operations
    // NOTE: The renderer uses openFile/openFiles/openFolder; we keep legacy aliases
    // in case older tests still reference them.
    openFile: vi.fn(),
    openFiles: vi.fn(),
    openFolder: vi.fn(),
    saveFile: vi.fn(),
    showMessage: vi.fn(),

    // Legacy aliases
    selectFolder: vi.fn(),
    selectFile: vi.fn(),
    selectFiles: vi.fn(),

    // Settings
    getSetting: vi.fn(),
    setSetting: vi.fn(),

    // Holding Directory
    getHoldingDirectory: vi.fn(),
    openHoldingDirectory: vi.fn(),
    listHoldingFiles: vi.fn(),
    deleteHoldingFiles: vi.fn(),
    deleteHoldingFilesOlderThanDays: vi.fn(),

    // Shell
    showInFolder: vi.fn(),
    openExternal: vi.fn(),

    // File listing
    listDirectory: vi.fn(),

    // Audio
    readAudioFile: vi.fn(),
};

// Mock console methods to reduce noise in tests
global.console = {
    ...console,
    log: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
};
