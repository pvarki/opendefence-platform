import type { Page } from "@playwright/test";

import { test, expect } from "@fixtures/admin";
import { gotoMtls, products, type Product } from "@helpers/deployment";

const DEPLOYED = products();

function productCard(shortname: string): string {
  return `[data-testid="product-card"][data-product-shortname="${shortname}"]`;
}

const expectRendered: Record<
  Exclude<Product["componentType"], "link">,
  (page: Page, shortname: string) => Promise<void>
> = {
  component: async (page, shortname) => {
    await expect(page.getByTestId("product-remote-loading")).toHaveCount(0);
    await expect(
      page.getByTestId("remote-component-fallback"),
      `${shortname} federated remote should have loaded`,
    ).toHaveCount(0);
  },
  markdown: async (page) => {
    await expect(page.getByTestId("markdown-renderer")).toBeVisible();
  },
};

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

    await expectRendered[componentType](adminPage, shortname);
  });
}
