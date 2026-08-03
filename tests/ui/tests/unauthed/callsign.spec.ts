import { test, expect } from "@playwright/test";
import { inviteCode } from "@helpers/deployment";

test.describe("callsign setup page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`/login?code=${encodeURIComponent(inviteCode())}`);
    await expect(page).toHaveURL(/\/callsign-setup(\?|$)/);
  });

  test("offers an editable callsign field", async ({ page }) => {
    await expect(page.getByTestId("callsign-input")).toBeEditable();
  });

  test("rejects non-alphanumeric characters", async ({ page }) => {
    await page.getByTestId("callsign-input").fill("bad name!");

    await expect(page.getByTestId("callsign-validation-error")).toBeVisible();
    await expect(page.getByTestId("callsign-submit-button")).toBeDisabled();
  });

  test("back returns to the login page", async ({ page }) => {
    await page.getByTestId("callsign-back-button").click();
    await expect(page).toHaveURL(/\/login(\?|$)/);
  });
});
