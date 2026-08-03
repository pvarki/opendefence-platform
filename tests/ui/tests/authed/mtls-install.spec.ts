import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";
import { seedCallsign } from "@helpers/seed";

const CALLSIGN = "Charlie123";

test.describe("mtls install page", () => {
  test.beforeEach(async ({ adminPage }) => {
    await seedCallsign(adminPage, CALLSIGN);
    await gotoMtls(adminPage, "/mtls-install");
  });

  test("offers the certificate download for the stored callsign", async ({
    adminPage,
  }) => {
    const installPage = adminPage.getByTestId("mtls-install-page");
    await expect(installPage).toBeVisible();
    await expect(installPage).not.toHaveAttribute("data-mtls-os", "");

    await expect(
      adminPage.getByTestId("mtls-callsign-display"),
    ).toHaveAttribute("data-callsign", CALLSIGN);

    const downloadButton = adminPage.getByTestId("mtls-download-button");
    await expect(downloadButton).toBeEnabled();
    await expect(downloadButton).toHaveAttribute(
      "data-mtls-downloading",
      "false",
    );
  });

  test("navigating on is blocked until the certificate is downloaded", async ({
    adminPage,
  }) => {
    const navigateLink = adminPage.getByTestId("mtls-navigate-link");

    await expect(navigateLink).toHaveAttribute("data-mtls-url", /\/\/mtls\./);
    await expect(navigateLink).toHaveAttribute("aria-disabled", "true");
  });
});
