import { test, expect } from "@playwright/test";

test("the chosen language persists across a reload", async ({ page }) => {
  await page.goto("/login");

  await page.getByTestId("language-switcher-trigger").click();
  await page.getByTestId("language-option-sv").click();

  const storedLanguage = () =>
    page.evaluate(() => window.localStorage.getItem("language"));

  await expect.poll(storedLanguage).toBe("sv");

  await page.reload();
  await expect.poll(storedLanguage).toBe("sv");
});
