import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";

test.describe("home page", () => {
  test.beforeEach(async ({ adminPage }) => {
    await gotoMtls(adminPage, "/");
  });

  test("the certificate signs the admin in", async ({ adminPage }) => {
    await expect(adminPage.getByTestId("home-page")).toBeVisible();
    await expect(
      adminPage.getByTestId("home-auth-required-warning"),
    ).toHaveCount(0);
    await expect(adminPage.getByTestId("admin-tools-nav-button")).toBeVisible();
  });

  test("the sidebar reports the admin role", async ({ adminPage }) => {
    await expect(adminPage.getByTestId("sidebar-user-info")).toHaveAttribute(
      "data-user-type",
      "admin",
    );
  });

  test("admin tools are reachable from the home page", async ({
    adminPage,
  }) => {
    await adminPage.getByTestId("admin-tools-nav-button").click();
    await expect(adminPage).toHaveURL(/\/admin-tools(\?|$)/);
  });
});
