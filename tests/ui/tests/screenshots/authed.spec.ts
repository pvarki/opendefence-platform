import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";
import {
  CAPTURE_TIME,
  LANGUAGES,
  SCREENSHOTS_ENABLED,
  capture,
} from "@helpers/screenshots";
import { setLanguage } from "@helpers/seed";

const PAGES = [
  { name: "home", path: "/", waitFor: "home-page" },
  { name: "admin-tools", path: "/admin-tools", waitFor: "admin-tools-type-selector" },
  {
    name: "admin-tools-services",
    path: "/admin-tools?type=services",
    waitFor: "admin-tools-page",
  },
  { name: "manage-users", path: "/manage-users", waitFor: "manage-users-page" },
  { name: "add-users", path: "/add-users", waitFor: "create-invite-button" },
  { name: "approve-users", path: "/approve-users", waitFor: "how-it-works-section" },
] as const;

test.describe("screenshots: admin", () => {
  test.skip(!SCREENSHOTS_ENABLED, "set SCREENSHOTS=1 to capture screenshots");

  for (const language of LANGUAGES) {
    test.describe(language, () => {
      for (const page of PAGES) {
        test(page.name, async ({ adminPage }, testInfo) => {
          await setLanguage(adminPage, language);
          await adminPage.clock.setFixedTime(CAPTURE_TIME);
          await gotoMtls(adminPage, page.path);
          await expect(adminPage.getByTestId(page.waitFor)).toBeVisible();

          await capture(adminPage, testInfo, language, page.name);
        });
      }
    });
  }
});
