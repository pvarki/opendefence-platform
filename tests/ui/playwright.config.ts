import { defineConfig, devices } from "@playwright/test";

import { BASE_URL } from "@helpers/deployment";

const testIgnore =
  process.env.SCREENSHOTS === "1" ? undefined : "screenshots/**";

export default defineConfig({
  testDir: "./tests",
  tsconfig: "./tsconfig.json",
  globalSetup: "./globalSetup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 1,
  timeout: 30_000,
  expect: { timeout: 15_000 },
  workers: 1,
  outputDir: "results/artifacts",
  reporter: [
    ["list"],
    ["junit", { outputFile: "results/junit.xml" }],
    ["html", { outputFolder: "results/html", open: "never" }],
  ],
  use: {
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chromium",
        viewport: { width: 1600, height: 900 },
      },
    },
    {
      name: "android",
      testIgnore,
      use: { ...devices["Pixel 7"], channel: "chromium" },
    },
  ],
});
