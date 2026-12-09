import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const hasWinChrome = process.platform === 'win32' && fs.existsSync(chromeExe);
const hasWinEdge = process.platform === 'win32' && fs.existsSync(edgeExe);

export default defineConfig({
  testDir: './tests/playwright',
  testMatch: '**/*.pw.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  use: {
    baseURL: process.env.PW_BASE_URL || 'http://localhost:3010',
    headless: true,
    trace: 'off',
  },
  projects: [
    {
      name: 'google-chrome',
      use: {
        browserName: 'chromium',
        launchOptions: {
          ...(hasWinChrome ? { executablePath: chromeExe } : {}),
          args: ['--no-sandbox', '--disable-gpu'],
        },
      },
    },
    ...(hasWinEdge
      ? [
          {
            name: 'microsoft-edge',
            use: {
              browserName: 'chromium',
              launchOptions: {
                executablePath: edgeExe,
                args: ['--no-sandbox', '--disable-gpu'],
              },
            },
          },
        ]
      : []),
  ],
});
