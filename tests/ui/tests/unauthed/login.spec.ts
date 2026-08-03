import { test, expect } from "@playwright/test";
import { inviteCode } from "@helpers/deployment";

test.describe("login page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
  });

  test("renders the code login form", async ({ page }) => {
    await expect(page.getByTestId("login-card")).toBeVisible();

    const codeInput = page.getByTestId("login-code-input");
    await expect(codeInput).toBeEditable();

    const submit = page.getByTestId("login-submit-button");
    await expect(submit).toBeDisabled();

    await codeInput.fill("ABCDEFGH");
    await expect(submit).toBeEnabled();

    await codeInput.fill("");
    await expect(submit).toBeDisabled();
  });

  test("normalizes the typed code to uppercase", async ({ page }) => {
    const codeInput = page.getByTestId("login-code-input");
    await codeInput.fill("abc123xy");
    await expect(codeInput).toHaveValue("ABC123XY");
  });

  test("certificate login points at the mtls subdomain", async ({ page }) => {
    await expect(page.getByTestId("login-cert-link")).toHaveAttribute(
      "href",
      /\/\/mtls\./,
    );
  });

  test("help button opens the login guide", async ({ page }) => {
    await page.getByTestId("login-help-button").click();
    await expect(page.locator("[role='dialog']")).toBeVisible();
  });

  test("a code in the query string logs in and asks for a callsign", async ({
    page,
  }) => {
    await page.goto(`/login?code=${encodeURIComponent(inviteCode())}`);

    await expect(page).toHaveURL(/\/callsign-setup(\?|$)/);
    await expect(page.getByTestId("callsign-input")).toBeVisible();
  });
});
