import { test, expect } from "@playwright/test";
import { MTLS_BASE_URL } from "@helpers/deployment";

test.describe("error page", () => {
  test("renders the code from the query string", async ({ page }) => {
    await page.goto("/error?code=mtls_fail");

    const content = page.getByTestId("error-content");
    await expect(content).toHaveAttribute("data-error-code", "mtls_fail");
    await expect(page.getByTestId("error-code")).toContainText(/MTLS_FAIL/i);
    await expect(page.getByTestId("error-return-home-button")).toBeVisible();
  });

  test("renders a generic error when no code is given", async ({ page }) => {
    await page.goto("/error");

    await expect(page.getByTestId("error-content")).toBeVisible();
    await expect(page.getByTestId("error-code")).toHaveCount(0);
  });

  test("return home leads to the login page", async ({ page }) => {
    await page.goto("/error?code=unauthorized");
    await page.getByTestId("error-return-home-button").click();

    await expect(page).toHaveURL(/\/login(\?|$)/);
  });

  test("the mtls host rejects a request with no client certificate", async ({
    page,
  }) => {
    await page.goto(MTLS_BASE_URL);

    await expect(page).toHaveURL(/\/error\?code=mtls_fail/);
    await expect(page.getByTestId("error-content")).toHaveAttribute(
      "data-error-code",
      "mtls_fail",
    );
  });
});
