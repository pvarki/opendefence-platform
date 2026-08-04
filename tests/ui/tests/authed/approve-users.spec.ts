import { test, expect } from "@fixtures/admin";
import { gotoMtls } from "@helpers/deployment";

test.describe("approve users page", () => {
  test("lists waiting users and explains the flow", async ({ adminPage }) => {
    await gotoMtls(adminPage, "/approve-users");

    await expect(adminPage.getByTestId("how-it-works-section")).toBeVisible();
    await expect(adminPage.getByTestId("waiting-users-list")).toBeVisible();
  });

  test("the how-it-works section expands", async ({ adminPage }) => {
    await gotoMtls(adminPage, "/approve-users");

    const toggle = adminPage.getByTestId("how-it-works-toggle");
    const before = await toggle.getAttribute("aria-expanded");

    await toggle.click();
    await expect
      .poll(() => toggle.getAttribute("aria-expanded"))
      .not.toBe(before);
  });
});

test.describe("approve-user deep link", () => {
  const CALLSIGN = "Bravo214";
  const APPROVAL_CODE = "7QMX4KTB";

  test("prefills the callsign and approval code", async ({ adminPage }) => {
    await gotoMtls(
      adminPage,
      `/approve-user?callsign=${CALLSIGN}&approvalcode=${APPROVAL_CODE}`,
    );

    await expect(adminPage.getByTestId("approve-user-page")).toHaveAttribute(
      "data-callsign",
      CALLSIGN,
    );
    await expect(adminPage.getByTestId("approve-user-code-input")).toHaveValue(
      APPROVAL_CODE,
    );
    await expect(
      adminPage.getByTestId("approve-user-approve-button"),
    ).toBeEnabled();
  });

  test("clearing the approval code blocks approval", async ({ adminPage }) => {
    await gotoMtls(
      adminPage,
      `/approve-user?callsign=${CALLSIGN}&approvalcode=${APPROVAL_CODE}`,
    );

    await adminPage.getByTestId("approve-user-code-input").fill("");
    await expect(
      adminPage.getByTestId("approve-user-approve-button"),
    ).toBeDisabled();
  });

  test("a link without a callsign falls back to the list", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, `/approve-user?approvalcode=${APPROVAL_CODE}`);

    await expect(adminPage).toHaveURL(/\/approve-users(\?|$)/);
    await expect(adminPage.getByTestId("how-it-works-section")).toBeVisible();
  });

  test("cancel returns to the list", async ({ adminPage }) => {
    await gotoMtls(
      adminPage,
      `/approve-user?callsign=${CALLSIGN}&approvalcode=${APPROVAL_CODE}`,
    );

    await adminPage.getByTestId("approve-user-cancel-button").click();

    await expect(adminPage).toHaveURL(/\/approve-users(\?|$)/);
    await expect(adminPage.getByTestId("waiting-users-list")).toBeVisible();
  });
});
