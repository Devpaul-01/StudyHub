import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests: a real browser against the real backend (PostgreSQL + Redis), the Vite dev server
 * and a fake LLM gateway. `npm run e2e` starts everything it needs:
 *
 *   1. fake gateway   :4010  (e2e/support/fake-services.mjs)
 *   2. backend        :5001  (resets and seeds the database, then `start-all.py`)
 *   3. frontend       :5173  (Vite; proxies /api to the backend)
 *
 * It needs a running PostgreSQL and Redis, and a Python environment with `requirements.txt` installed.
 * See e2e/README.md for the variables below.
 */
const CI = !!process.env.CI
// Server logs are only worth reading when something is wrong: E2E_DEBUG=1 prints them.
const serverLogs = process.env.E2E_DEBUG ? ('pipe' as const) : ('ignore' as const)
const FRONTEND = 'http://localhost:5173'
const BACKEND = 'http://localhost:5001'
const GATEWAY = 'http://localhost:4010'

const python = process.env.E2E_PYTHON ?? 'python3'
const backendEnv = {
  DATABASE_NEW_URL: process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/studyhub_e2e',
  REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/5',
  // A local or CI PostgreSQL has no TLS, and the backend asks for it unless told otherwise.
  DB_SSLMODE: process.env.DB_SSLMODE ?? 'disable',
  SECRET_KEY: 'e2e-only-secret',
  FLASK_ENV: 'development',
  CORS_ALLOWED_ORIGINS: FRONTEND,
  SCHEDULER_ENABLED: 'false',
  RATE_LIMIT_ENABLED: 'false',
  PORT: '5001',
  LLM_GATEWAY_BASE_URL: GATEWAY,
  LLM_GATEWAY_API_KEY: 'e2e-gateway-key',
  // Cloudinary calls go to the same fake server.
  CLOUDINARY_CLOUD_NAME: 'e2ecloud',
  CLOUDINARY_API_KEY: 'e2ekey',
  CLOUDINARY_API_SECRET: 'e2esecret',
  CLOUDINARY_UPLOAD_PREFIX: GATEWAY,
  // Outgoing email goes to the fake server too.
  MAIL_SERVER: 'localhost',
  MAIL_PORT: '4025',
  MAIL_USE_TLS: 'False',
  MAIL_USERNAME: 'no-reply@studyhub.test',
  MAIL_PASSWORD: 'e2e',
  MAIL_DEFAULT_SENDER: 'no-reply@studyhub.test',
  PUBLIC_BASE_URL: FRONTEND,
  PYTHONPATH: '.',
}

// Where Playwright's own browsers cannot be downloaded, point at any Chromium build.
const chromiumPath = process.env.PW_CHROMIUM_PATH
const launchOptions = chromiumPath
  ? { executablePath: chromiumPath, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] }
  : {}

export default defineConfig({
  testDir: './e2e',
  // One shared database, so tests run one at a time, in file order.
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  forbidOnly: CI,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: FRONTEND,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions,
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions }, dependencies: ['setup'], testIgnore: [/auth\.setup\.ts/, /layout\.spec\.ts/] },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, launchOptions }, dependencies: ['setup'], testMatch: /layout\.spec\.ts/ },
  ],
  webServer: [
    {
      command: 'node e2e/support/fake-services.mjs',
      url: `${GATEWAY}/health`,
      reuseExistingServer: !CI,
      timeout: 15_000,
    },
    {
      // Reset + seed the database, then start the API and its worker.
      command: `bash -c "${python} scripts/seed_e2e.py && exec ${python} start-all.py"`,
      cwd: '..',
      env: backendEnv,
      url: `${BACKEND}/health`,
      reuseExistingServer: !CI,
      timeout: 180_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 3_000 },
      stdout: serverLogs,
      stderr: serverLogs,
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: FRONTEND,
      stdout: serverLogs,
      stderr: serverLogs,
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
  ],
})
