import { expect, type Page } from "@playwright/test";

import { gotoMtls } from "@helpers/deployment";

export async function createInviteCode(page: Page): Promise<string> {
  await page.getByTestId("create-invite-button").click();
  await page.getByTestId("create-invite-confirm").click();
  await page.waitForURL(/\/invite-code\/[A-Z0-9]+$/);

  const code = page.url().match(/\/invite-code\/([A-Z0-9]+)$/)?.[1] ?? "";
  expect(code, "expected /invite-code/<CODE> to carry the new code").toMatch(
    /^[A-Z0-9]{8}$/,
  );
  return code;
}

export async function deleteInviteCode(
  page: Page,
  code: string,
): Promise<void> {
  await gotoMtls(page, "/add-users");
  await page.getByTestId("invite-code-filter").fill(code);
  await page.getByTestId("select-multiple-button").click();
  await page.locator(inviteCodeItem(code)).click();
  await page.getByTestId("bulk-delete-button").click();
  await page.getByTestId("type-confirmation-modal-confirm").click();
  await expect(page.locator(inviteCodeItem(code))).toHaveCount(0);
}

export function inviteCodeItem(code: string): string {
  return `[data-testid="invite-code-item"][data-invite-code="${code}"]`;
}
