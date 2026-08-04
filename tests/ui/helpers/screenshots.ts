import path from "node:path";

import { expect, type Page, type TestInfo } from "@playwright/test";

export const LANGUAGES = ["en", "fi", "sv"] as const;

// Affects UI content. Pinned to have identical screenshots across runs.
export const CAPTURE_TIME = new Date("2026-01-05T09:00:00");

const SCREENSHOT_DIR = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "results",
  "screenshots",
);

// results/screenshots/<project>/<language>/<name>.png
function screenshotPath(
  testInfo: TestInfo,
  language: string,
  name: string,
): string {
  return path.join(
    SCREENSHOT_DIR,
    testInfo.project.name,
    language,
    `${name}.png`,
  );
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForLoadState("networkidle").catch(() => undefined);

  await page
    .evaluate(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      await (document as Document & { fonts?: { ready: Promise<unknown> } })
        .fonts?.ready;

      (document.activeElement as HTMLElement | null)?.blur?.();
      window.getSelection()?.removeAllRanges();
    })
    .catch(() => undefined);

  const toasts = page.locator("[data-sonner-toast]");
  await expect(toasts)
    .toHaveCount(0, { timeout: 10_000 })
    .catch(() => undefined);
}

export async function capture(
  page: Page,
  testInfo: TestInfo,
  language: string,
  name: string,
): Promise<void> {
  await settle(page);
  await page.screenshot({
    path: screenshotPath(testInfo, language, name),
    fullPage: true,
    animations: "disabled",
    caret: "hide",
  });
}
