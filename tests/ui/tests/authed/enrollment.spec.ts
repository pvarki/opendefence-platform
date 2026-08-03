import type { Page } from "@playwright/test";

import { test, expect } from "@fixtures/admin";
import { BASE_URL, gotoMtls } from "@helpers/deployment";
import { createInviteCode } from "@helpers/invite";
import { setLanguage } from "@helpers/seed";

async function fillApprovalCode(page: Page, code: string): Promise<void> {
  const mobileInput = page.getByTestId("approval-code-mobile-input");
  if (await mobileInput.isVisible().catch(() => false)) {
    await mobileInput.fill(code);
    return;
  }

  const chars = page.locator("[data-testid^='approval-code-char-']");
  await expect(chars).toHaveCount(code.length);
  for (let i = 0; i < code.length; i += 1) {
    await chars.nth(i).fill(code[i]!);
  }
}

test("an admin invites a user, who enrolls and gets approved", async ({
  adminPage,
  adminContext,
}) => {
  test.slow();

  await gotoMtls(adminPage, "/add-users");
  const invite = await createInviteCode(adminPage);

  const callsign = `Delta${Date.now().toString().slice(-6)}`;
  const userPage = await adminContext.newPage();
  await setLanguage(userPage, "en");

  await userPage.goto(`${BASE_URL}/login?code=${invite}`);
  await userPage.waitForURL(/\/callsign-setup(\?|$)/);

  await userPage.getByTestId("callsign-input").fill(callsign);
  await userPage.getByTestId("callsign-submit-button").click();
  await userPage.waitForURL(/\/waiting-room(\?|$)/);

  const approvalCode = await userPage.evaluate(
    () => window.localStorage.getItem("approveCode") ?? "",
  );
  expect(approvalCode, "the waiting room should hold an approval code").toMatch(
    /^[A-Z0-9]{8}$/,
  );

  await gotoMtls(adminPage, "/approve-users");
  const waitingUser = adminPage.locator(
    `[data-testid="waiting-user-item"][data-callsign="${callsign}"]`,
  );
  await expect(waitingUser).toBeVisible();
  await waitingUser.click();

  const dialog = adminPage.getByTestId("approve-user-dialog");
  await expect(dialog).toBeVisible();
  await fillApprovalCode(adminPage, approvalCode);
  await adminPage.getByTestId("approve-user-approve-button").click();

  await expect(dialog).toBeHidden();
  await expect(waitingUser).toHaveCount(0);

  // The waiting room polls for approval and forwards to the certificate download.
  await userPage.waitForURL(/\/mtls-install(\?|$)/);
});
