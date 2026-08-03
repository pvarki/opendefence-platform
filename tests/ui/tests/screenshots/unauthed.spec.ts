import { test, expect } from "@playwright/test";

import { inviteCode } from "@helpers/deployment";
import { LANGUAGES, SCREENSHOTS_ENABLED, capture } from "@helpers/screenshots";
import { setLanguage } from "@helpers/seed";

const CALLSIGN = "Echo507";
const APPROVAL_CODE = "HQ6AB7RC";

test.describe("screenshots: public", () => {
  test.skip(!SCREENSHOTS_ENABLED, "set SCREENSHOTS=1 to capture screenshots");

  for (const language of LANGUAGES) {
    test.describe(language, () => {
      test.beforeEach(async ({ page }) => {
        await setLanguage(page, language);
      });

      test("login", async ({ page }, testInfo) => {
        await page.goto("/login");
        await expect(page.getByTestId("login-card")).toBeVisible();
        await capture(page, testInfo, language, "login");
      });

      test("callsign-setup", async ({ page }, testInfo) => {
        await page.goto(`/login?code=${encodeURIComponent(inviteCode())}`);
        const input = page.getByTestId("callsign-input");
        await expect(input).toBeVisible();
        await capture(page, testInfo, language, "callsign-setup");

        await input.fill(CALLSIGN);
        await capture(page, testInfo, language, "callsign-setup-filled");
      });

      test("waiting-room", async ({ page }, testInfo) => {
        await page.addInitScript(
          ([callsign, code]) => {
            window.localStorage.setItem("callsign", callsign!);
            window.localStorage.setItem("approveCode", code!);
          },
          [CALLSIGN, APPROVAL_CODE],
        );

        await page.goto("/waiting-room");
        await expect(page.getByTestId("approval-code-display")).toBeVisible();
        await capture(page, testInfo, language, "waiting-room");
      });

      test("error-mtls-fail", async ({ page }, testInfo) => {
        await page.goto("/error?code=mtls_fail");
        await expect(page.getByTestId("error-content")).toBeVisible();
        await capture(page, testInfo, language, "error-mtls-fail");
      });
    });
  }
});
