import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";

test.describe("admin tools page", () => {
  test("the landing page offers user management and external services", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, "/admin-tools");

    const selector = adminPage.getByTestId("admin-tools-type-selector");
    await expect(selector).toBeVisible();
    await expect(adminPage.getByTestId("admin-tools-forbidden")).toHaveCount(0);
    await expect(selector.getByTestId("admin-tool-card")).toHaveCount(2);
  });

  test("the user management section links to the user and MDM pages", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, "/admin-tools?type=users");

    await expect(adminPage.getByTestId("admin-tools-page")).toHaveAttribute(
      "data-admin-tools-type",
      "users",
    );
    await expect(
      adminPage.getByTestId("admin-tools-section-group"),
    ).toHaveAttribute("data-section-key", "common.userManagement");

    const cards = adminPage.getByTestId("admin-tool-card");
    await expect(cards).toHaveCount(4);
    for (const card of await cards.all()) {
      await expect(card).toHaveAttribute("data-admin-tool-action", "navigate");
    }

    await cards.first().click();
    await expect(adminPage).toHaveURL(/\/manage-users(\?|$)/);
  });

  test("the services section opens Keycloak in a modal", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, "/admin-tools?type=services");

    await expect(adminPage.getByTestId("admin-tools-page")).toHaveAttribute(
      "data-admin-tools-type",
      "services",
    );

    const keycloak = adminPage.locator(
      "[data-testid='admin-tool-card'][data-admin-tool-key='adminTools.keycloakTitle']",
    );
    await expect(keycloak).toBeVisible();
    await expect(keycloak).toHaveAttribute("data-admin-tool-action", "modal");
  });
});
