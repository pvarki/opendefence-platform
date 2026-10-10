import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";
import { seedCallsign, seedWizardStep } from "@helpers/seed";

const CALLSIGN = "Charlie123";

test.describe("mtls install page", () => {
  test.beforeEach(async ({ adminPage }) => {
    await seedCallsign(adminPage, CALLSIGN);
  });

  test("offers the certificate download for the stored callsign", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, "/mtls-install");

    const installPage = adminPage.getByTestId("mtls-install-page");
    await expect(installPage).toBeVisible();
    await expect(installPage).not.toHaveAttribute("data-mtls-os", "");

    const downloadButton = adminPage.getByTestId("mtls-download-button");
    await expect(downloadButton).toBeEnabled();
    await expect(downloadButton).toHaveAttribute(
      "data-mtls-downloading",
      "false",
    );
  });

  test("navigating on is blocked until the certificate is installed", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, "/mtls-install");

    await expect(adminPage.getByTestId("mtls-download-button")).toBeVisible();
    await expect(adminPage.getByTestId("mtls-navigate-link")).toHaveCount(0);
  });

  test("the install step shows the callsign as the password", async ({
    adminPage,
  }) => {
    await seedWizardStep(adminPage, CALLSIGN, 1);
    await gotoMtls(adminPage, "/mtls-install");

    await expect(
      adminPage.getByTestId("mtls-callsign-display"),
    ).toHaveAttribute("data-callsign", CALLSIGN);
  });

  test("the done step links to the mtls host", async ({ adminPage }) => {
    await seedWizardStep(adminPage, CALLSIGN, 2);
    await gotoMtls(adminPage, "/mtls-install");

    await expect(adminPage.getByTestId("mtls-navigate-link")).toHaveAttribute(
      "data-mtls-url",
      /\/\/mtls\./,
    );
  });
});
