import { test, expect } from "@fixtures/admin";
import { FILES_BASE_URL, gotoMtls, products } from "@helpers/deployment";

if (products().some((product) => product.shortname === "files")) {
  test("the Files portal link lets an admin browse the published directory", async ({
    adminPage,
  }) => {
    await gotoMtls(adminPage, "/");
    await adminPage
      .locator('[data-product-shortname="files"]')
      .getByTestId("product-card-launch-button")
      .click();
    await expect(adminPage.getByTestId("exit-confirm-url")).toHaveText(
      FILES_BASE_URL.href,
    );
    const popup = adminPage.waitForEvent("popup");
    await adminPage.getByTestId("exit-confirm-continue").click();
    const files = await popup;
    await expect(files).toHaveURL(FILES_BASE_URL.href);
    await files
      .locator("#f + ul")
      .getByRole("link", { name: "/published/" })
      .click();
    await expect(files).toHaveURL(new URL("/published/", FILES_BASE_URL).href);
    await expect(files.locator("#files")).toBeVisible();
  });
}
