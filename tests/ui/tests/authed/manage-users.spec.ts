import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";

const CURRENT_USER_ROW =
  "[data-testid='user-list-item'][data-user-current='true']";

test.describe("manage users page", () => {
  test.beforeEach(async ({ adminPage }) => {
    await gotoMtls(adminPage, "/manage-users");
    await expect(adminPage.getByTestId("manage-users-page")).toBeVisible();
    await expect(adminPage.getByTestId("manage-users-forbidden")).toHaveCount(
      0,
    );
  });

  test("the administrators list marks exactly one row as you", async ({
    adminPage,
  }) => {
    const admins = adminPage.getByTestId("administrators-list");
    await expect(admins).toHaveAttribute("data-user-list-open", "true");
    await expect(admins.locator(CURRENT_USER_ROW)).toHaveCount(1);
  });

  test("bulk mode toggles the selection bar", async ({ adminPage }) => {
    const managePage = adminPage.getByTestId("manage-users-page");
    const bulkBar = adminPage.getByTestId("manage-users-bulk-actions-bar");

    await expect(managePage).toHaveAttribute("data-bulk-mode", "false");
    await expect(bulkBar).toHaveCount(0);

    await adminPage.getByTestId("manage-users-bulk-toggle").click();
    await expect(managePage).toHaveAttribute("data-bulk-mode", "true");

    await adminPage.getByTestId("manage-users-bulk-toggle").click();
    await expect(managePage).toHaveAttribute("data-bulk-mode", "false");
    await expect(bulkBar).toHaveCount(0);
  });

  test("you cannot demote or remove yourself", async ({ adminPage }) => {
    await adminPage
      .getByTestId("administrators-list")
      .locator(CURRENT_USER_ROW)
      .click();

    const dialog = adminPage.getByTestId("user-management-dialog");
    await expect(dialog).toHaveAttribute("data-user-is-admin", "true");
    await expect(dialog).toHaveAttribute("data-user-is-current", "true");
    await expect(
      dialog.getByTestId("user-management-dialog-demote-button"),
    ).toBeDisabled();
    await expect(
      dialog.getByTestId("user-management-dialog-remove-button"),
    ).toBeDisabled();

    await dialog.getByTestId("user-management-dialog-back-button").click();
    await expect(dialog).toBeHidden();
  });

  test("the help button reopens the walkthrough", async ({ adminPage }) => {
    const dialog = adminPage.getByTestId("manage-users-walkthrough-dialog");
    await expect(dialog).toHaveCount(0);

    await adminPage.getByTestId("manage-users-help-button").click();
    await expect(dialog).toBeVisible();

    await dialog.getByTestId("manage-users-walkthrough-got-it-button").click();
    await expect(dialog).toBeHidden();
  });
});
