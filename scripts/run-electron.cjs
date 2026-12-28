#!/usr/bin/env node
/**
 * Wrapper script to run electron-vite with ELECTRON_RUN_AS_NODE unset.
 * This is needed because VS Code sets ELECTRON_RUN_AS_NODE=1 which
 * prevents require('electron') from returning the proper module.
 */
const { spawn } = require('child_process');

// Remove ELECTRON_RUN_AS_NODE from environment
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

// Get the command from arguments (e.g., "dev" or "preview")
const args = process.argv.slice(2);

// Run electron-vite with the cleaned environment
const child = spawn('npx', ['electron-vite', ...args], {
  stdio: 'inherit',
  env,
  shell: true,
});

child.on('close', (code) => {
  process.exit(code || 0);
});
