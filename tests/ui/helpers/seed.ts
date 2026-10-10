import type { Page } from "@playwright/test";

export async function setLanguage(page: Page, lang: string): Promise<void> {
  await page.addInitScript((value: string) => {
    window.localStorage.setItem("language", value);
  }, lang);
}

/** The onboarding tour and per-page walkthroughs open over the UI on first visit. */
export async function suppressWalkthroughDialogs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem.bind(window.localStorage);
    Storage.prototype.getItem = function patchedGetItem(
      key: string,
    ): string | null {
      if (key.includes("-onboarding-steps-")) return "[]";
      if (key.includes("-onboarding-role-")) return "admin";
      if (key.includes("-onboarding-")) return "true";
      if (
        key.startsWith("manage-users-walkthrough-") ||
        key.startsWith("add-users-walkthrough-")
      ) {
        return "true";
      }
      return originalGetItem(key);
    };
  });
}

export async function openSidebar(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("sidebar-open", "true");
  });
}

export async function seedCallsign(
  page: Page,
  callsign: string,
): Promise<void> {
  await page.addInitScript((value: string) => {
    window.localStorage.setItem("callsign", value);
  }, callsign);
}

/** Resumes every guided mTLS install flow at `step` (0 download, 1 install, 2 done). */
export async function seedWizardStep(
  page: Page,
  callsign: string,
  step: number,
): Promise<void> {
  await page.addInitScript(
    ({ value }: { value: string }) => {
      for (const os of ["android", "ios", "mac", "win", "linux"]) {
        window.localStorage.setItem(`mtls_${os}_step`, value);
      }
    },
    { value: `${callsign}:${step}:${step}` },
  );
}
