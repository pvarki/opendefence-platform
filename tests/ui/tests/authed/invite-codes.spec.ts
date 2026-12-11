import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";
import {
  createInviteCode,
  deleteInviteCode,
  inviteCodeItem,
} from "@helpers/invite";

test.describe("invite codes", () => {
  test.beforeEach(async ({ adminPage }) => {
    await gotoMtls(adminPage, "/add-users");
    await expect(adminPage.getByTestId("create-invite-button")).toBeVisible();
  });

  test("a new code can be disabled, enabled and deleted", async ({
    adminPage,
  }) => {
    const code = await createInviteCode(adminPage);

    await gotoMtls(adminPage, "/add-users");
    await adminPage.getByTestId("invite-code-filter").fill(code);

    const row = adminPage.locator(inviteCodeItem(code));
    const status = row.getByTestId("invite-code-status");
    const selectMultiple = adminPage.getByTestId("select-multiple-button");
    await expect(row).toBeVisible();

    // The bulk actions only exist once something is selected.
    await expect(adminPage.getByTestId("bulk-disable-button")).toHaveCount(0);

    await selectMultiple.click();
    await row.click();
    await expect(row).toHaveAttribute("data-invite-selected", "true");
    await adminPage.getByTestId("bulk-disable-button").click();
    await expect(status).toHaveAttribute("data-invite-status", "inactive");

    await selectMultiple.click();
    await row.click();
    await adminPage.getByTestId("bulk-enable-button").click();
    await expect(status).toHaveAttribute("data-invite-status", "active");

    await selectMultiple.click();
    await row.click();
    await adminPage.getByTestId("bulk-delete-button").click();
    await adminPage.getByTestId("type-confirmation-modal-confirm").click();
    await expect(row).toHaveCount(0);

    await adminPage.reload();
    await adminPage.getByTestId("invite-code-filter").fill(code);
    await expect(adminPage.locator(inviteCodeItem(code))).toHaveCount(0);
  });

  test("the filter narrows the list to one code", async ({ adminPage }) => {
    const code = await createInviteCode(adminPage);

    try {
      await gotoMtls(adminPage, "/add-users");
      const filter = adminPage.getByTestId("invite-code-filter");
      const items = adminPage.getByTestId("invite-code-item");
      await expect(items.first()).toBeVisible();

      await filter.fill("ABCDEFGH");
      await expect(items).toHaveCount(0);

      await filter.fill(code);
      await expect(adminPage.locator(inviteCodeItem(code))).toBeVisible();
    } finally {
      await deleteInviteCode(adminPage, code);
    }
  });

  test("the detail page shows the code, a QR card and a login link", async ({
    adminPage,
  }) => {
    const code = await createInviteCode(adminPage);

    try {
      await expect(adminPage.getByTestId("invite-code-page")).toBeVisible();
      await expect(adminPage.getByTestId("invite-code-value")).toHaveText(code);
      await expect(
        adminPage.getByTestId("invite-export-pdf-button"),
      ).toBeVisible();

      const qrCard = adminPage.getByTestId("invite-qr-card");
      await expect(qrCard).toHaveAttribute(
        "data-invite-url",
        new RegExp(`/login\\?code=${code}$`),
      );

      await adminPage.getByTestId("invite-code-back-button").click();
      await expect(adminPage).toHaveURL(/\/add-users(\?|$)/);
      await expect(adminPage.getByTestId("create-invite-button")).toBeVisible();
    } finally {
      await deleteInviteCode(adminPage, code);
    }
  });

  test("the code can be copied to the clipboard", async ({
    adminPage,
    adminContext,
  }) => {
    await adminContext.grantPermissions(["clipboard-read", "clipboard-write"]);
    const code = await createInviteCode(adminPage);

    try {
      const copyButton = adminPage.getByTestId("invite-copy-button");
      await expect(copyButton).toHaveAttribute("data-invite-copied", "false");

      await copyButton.click();
      await expect(copyButton).toHaveAttribute("data-invite-copied", "true");
    } finally {
      await deleteInviteCode(adminPage, code);
    }
  });
});
