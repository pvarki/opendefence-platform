import { test, expect } from "@playwright/test";

test("with no callsign there is no certificate to download", async ({
  page,
}) => {
  await page.goto("/mtls-install");

  await expect(page.getByTestId("mtls-download-button")).toBeDisabled();
});
