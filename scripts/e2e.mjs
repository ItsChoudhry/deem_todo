#!/usr/bin/env node
/**
 * End-to-end browser verification for Deem's Todo.
 * Starts todo-server serving web/dist against a fresh temporary SQLite DB and
 * exercises every tab and feature (Auth, Today, Repeating Done-today & Tomorrow
 * reset, Rollover ON/OFF + Skip, Week Next-7-Days, Routines, History, Settings).
 *
 * Usage:
 *   npm --prefix web run build && cargo build -p todo-server && node scripts/e2e.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function loadPlaywright() {
  const candidates = [
    path.join(ROOT, 'web/package.json'),
    '/home/nazuko/projects/bus_remake/web/package.json',
  ];
  for (const pkg of candidates) {
    if (!fs.existsSync(pkg)) continue;
    try {
      const req = createRequire(pkg);
      return req('playwright-core');
    } catch {}
  }
  throw new Error('Could not resolve playwright-core. Install it with: npm --prefix web i -D playwright-core');
}

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cacheDir = path.join(os.homedir(), '.cache/ms-playwright');
  if (fs.existsSync(cacheDir)) {
    for (const entry of fs.readdirSync(cacheDir)) {
      const candidate = path.join(cacheDir, entry, 'chrome-linux64/chrome');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

const { chromium } = loadPlaywright();
const PORT = Number(process.env.E2E_PORT || 18085);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'deems-todo-e2e-'));
const DB_PATH = path.join(TMP_DIR, 'e2e.db');
const SERVER_BIN = path.join(ROOT, 'target/debug/todo-server');

if (!fs.existsSync(SERVER_BIN)) {
  throw new Error(`Missing ${SERVER_BIN}. Run: cargo build -p todo-server`);
}
if (!fs.existsSync(path.join(ROOT, 'web/dist/index.html'))) {
  throw new Error('Missing web/dist/index.html. Run: npm --prefix web run build');
}

const server = spawn(SERVER_BIN, [], {
  env: {
    ...process.env,
    BIND_ADDR: `127.0.0.1:${PORT}`,
    DATABASE_PATH: DB_PATH,
    STATIC_DIR: path.join(ROOT, 'web/dist'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitForHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('todo-server failed to start');
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

try {
  await waitForHealth();
  const browser = await chromium.launch({
    headless: true,
    executablePath: findChrome(),
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });

  // 1. Auth: Create Account
  await page.getByRole('tab', { name: 'Create Account' }).click();
  await page.getByLabel('Your name').fill('Deem');
  await page.getByLabel(/PIN/).fill('2468');
  await page.getByRole('button', { name: 'Create Account' }).click();
  await page.getByRole('heading', { name: /^To Do$/ }).waitFor();

  // Seed 2 yesterday tasks (1 rollover ON, 1 rollover OFF)
  const { tomorrowStr } = await page.evaluate(async () => {
    const now = new Date(Date.now() - 4 * 3600 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const yest = fmt(new Date(now.getTime() - 24 * 3600 * 1000));
    const tmrw = fmt(new Date(now.getTime() + 24 * 3600 * 1000));
    await fetch('/api/v1/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Mail birthday card',
        kind: 'one_off',
        scheduledDate: yest,
        rolloverIfMissed: true,
      }),
    });
    await fetch('/api/v1/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Missed yesterday livestream',
        kind: 'one_off',
        scheduledDate: yest,
        rolloverIfMissed: false,
      }),
    });
    return { tomorrowStr: tmrw };
  });
  await page.reload({ waitUntil: 'networkidle' });

  const todoCol = page.getByLabel('To Do');
  const doneCol = page.getByLabel('Done');

  // 2. Verify rollover ON shows, rollover OFF does NOT, and Skip dismisses rollover
  await todoCol.getByText('Mail birthday card').waitFor();
  assert((await todoCol.getByText('From yesterday').count()) === 1, 'Expected From yesterday pill');
  assert((await page.getByText('Missed yesterday livestream').count()) === 0, 'No-rollover missed task must stay hidden');
  await todoCol.getByRole('button', { name: 'Skip' }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('Mail birthday card'));

  // 3. Add a Daily repeating task -> tick it -> moves to Done today -> fresh Tomorrow!
  await page.getByLabel('New task title').fill('Take vitamins');
  await page.getByRole('button', { name: 'Repeating' }).click();
  await page.getByRole('button', { name: 'Add' }).click();
  await todoCol.getByText('Take vitamins').waitFor();

  await page.getByLabel('Mark "Take vitamins" done').click();
  await doneCol.getByText('Take vitamins').waitFor();
  assert((await todoCol.getByText('Take vitamins').count()) === 0, 'Daily task must leave To Do');

  await page.getByLabel('Day navigation').getByRole('button', { name: 'Tomorrow' }).click();
  await todoCol.getByText('Take vitamins').waitFor();
  assert((await doneCol.getByText('Take vitamins').count()) === 0, 'Tomorrow Done must be empty');

  // 4. Week tab: Next 7 Days starting Today, quick-add for Tomorrow via '+' button, click to edit, click day header
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Week' }).click();
  await page.getByText('Next 7 Days', { exact: true }).waitFor();
  await page.locator('.week-day-card').first().waitFor();
  const weekCards = await page.locator('.week-day-card').count();
  assert(weekCards === 7, `Expected 7 day cards in Week view, got ${weekCards}`);

  // Quick-add a task onto Tomorrow in Week view using the visible '+' submit button
  await page.getByLabel(`Add task for ${tomorrowStr}`).fill('Pick up dry cleaning');
  await page.getByLabel(`Submit task for ${tomorrowStr}`).click();
  await page.locator('.week-item-title-btn', { hasText: 'Pick up dry cleaning' }).waitFor();

  // Click task in Week view to edit it
  await page.locator('.week-item-title-btn', { hasText: 'Pick up dry cleaning' }).click();
  await page.getByRole('dialog', { name: 'Edit task' }).waitFor();
  await page.getByLabel('Title').fill('Pick up dry cleaning & milk');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.locator('.week-item-title-btn', { hasText: 'Pick up dry cleaning & milk' }).waitFor();

  // Tick it directly inside Week view
  await page.getByLabel(`Mark "Pick up dry cleaning & milk" done on ${tomorrowStr}`).click();
  await page.getByLabel(`Move "Pick up dry cleaning & milk" back to To Do on ${tomorrowStr}`).waitFor();

  // 5. Routines tab: Create a routine directly, Pause it, Resume it
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Routines' }).click();
  await page.getByRole('heading', { name: /^Routines$/ }).waitFor();
  await page.getByLabel('New routine title').fill('Water houseplants');
  await page.getByLabel('Repeat cadence').selectOption('after_completion');
  await page.getByRole('button', { name: 'Add Routine' }).click();
  await page.getByText('Water houseplants').waitFor();

  await page.getByRole('button', { name: 'Pause' }).first().click();
  await page.getByText(/Paused Routines \(1\)/).waitFor();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('Paused Routines'));

  // 6. History tab: Consistency dots & Completed Logbook
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'History' }).click();
  await page.getByText('Routine Rhythm').waitFor();
  await page.getByText('Completed Logbook').waitFor();
  await page.getByText('Take vitamins').first().waitFor();
  assert((await page.getByText('Take vitamins').count()) >= 2, 'Take vitamins must appear in Rhythm & Logbook');

  // 7. Settings modal: Dark mode & Night-owl reset hour
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Appearance').selectOption('dark');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark');
  await page.getByLabel(/New day starts at/i).selectOption('3');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join('; ')}`);
  console.log('✓ All Deem\'s Todo E2E checks passed (Auth, Today, Rollover, Repeating Done, Week, Routines, History, Settings)');
  await browser.close();
} finally {
  server.kill('SIGTERM');
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}
