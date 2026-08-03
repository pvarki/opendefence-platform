import { test, expect } from "@fixtures/admin";
import { gotoMtls, products } from "@helpers/deployment";

const DEPLOYED = products();

function productCard(shortname: string): string {
  return `[data-testid="product-card"][data-product-shortname="${shortname}"]`;
}

test("the deployment registered at least one integration", () => {
  expect(DEPLOYED.length).toBeGreaterThan(0);
});

test("every integration providing a description is offered on the home page", async ({
  adminPage,
}) => {
  await gotoMtls(adminPage, "/");

  const grid = adminPage.getByTestId("product-grid");
  await expect(grid).toBeVisible();
  await expect(grid.getByTestId("product-card")).toHaveCount(DEPLOYED.length);

  for (const { shortname } of DEPLOYED) {
    const card = grid.locator(productCard(shortname));
    await expect(card, `${shortname} should have a card`).toBeVisible();
    await expect(
      card,
      `${shortname} should report a reachable backend`,
    ).toHaveAttribute("data-product-valid", "true");
  }
});

for (const { shortname, componentType } of DEPLOYED) {
  if (componentType === "link") {
    test(`the ${shortname} link warns before leaving the deployment`, async ({
      adminPage,
    }) => {
      await gotoMtls(adminPage, "/");
      await adminPage
        .locator(productCard(shortname))
        .getByTestId("product-card-launch-button")
        .click();

      await expect(adminPage.getByTestId("exit-confirm-dialog")).toBeVisible();
      await expect(adminPage.getByTestId("exit-confirm-url")).not.toBeEmpty();
      await expect(adminPage).toHaveURL(/\/$/);
    });
    continue;
  }

  test(`the ${shortname} product page mounts its ${componentType}`, async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, `/product/${shortname}`);

    const productPage = adminPage.getByTestId("product-page");
    await expect(productPage).toBeVisible();
    await expect(productPage).toHaveAttribute(
      "data-product-shortname",
      shortname,
    );
    await expect(productPage).toHaveAttribute(
      "data-product-component-type",
      componentType,
    );
    await expect(adminPage.getByTestId("product-error")).toHaveCount(0);

    if (componentType === "component") {
      await expect(adminPage.getByTestId("product-remote-loading")).toHaveCount(0);
      await expect(
        adminPage.getByTestId("remote-component-fallback"),
        `${shortname} federated remote should have loaded`,
      ).toHaveCount(0);
    }

    if (componentType === "markdown") {
      await expect(adminPage.getByTestId("markdown-renderer")).toBeVisible();
    }
  });
}
