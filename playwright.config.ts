import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  workers: process.env.CI ? 2 : 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  timeout: 45000,
  // The whole run; one hung test must not hold the job until the runner gives up.
  globalTimeout: 6 * 60000,
  use: {
    baseURL:
      process.env.WALZER_URL ??
      `http://127.0.0.1:4173${process.env.WALZER_BASE ?? "/"}`,
    headless: true,
    screenshot: "only-on-failure",
    viewport: { width: 1360, height: 1050 },
    launchOptions: {
      // Use an installed Chromium when set; otherwise Playwright's own download.
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ["--no-sandbox"],
    },
  },
  // Reuses a server already on :4173, or builds and serves the production bundle,
  // which the built-worklet test needs, with its samples (the tests run offline).
  webServer: process.env.WALZER_URL
    ? undefined
    : {
        command: "VITE_WALZER_AUDIO=local npm run build && npm run preview",
        url: `http://127.0.0.1:4173${process.env.WALZER_BASE ?? "/"}`,
        reuseExistingServer: true,
        timeout: 60000,
      },
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  outputDir: "artifacts/browser",
});
