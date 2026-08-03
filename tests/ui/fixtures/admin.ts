import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
} from "@playwright/test";

import { BASE_URL, clientCertificates } from "@helpers/deployment";
import {
  openSidebar,
  setLanguage,
  suppressWalkthroughDialogs,
} from "@helpers/seed";

type AdminFixtures = {
  adminContext: BrowserContext;
  adminPage: Page;
};

export const test = base.extend<AdminFixtures>({
  adminContext: async ({ browser }, use) => {
    const context = await browser.newContext({
      baseURL: BASE_URL,
      ignoreHTTPSErrors: true,
      clientCertificates,
    });
    await use(context);
    await context.close();
  },
  adminPage: async ({ adminContext }, use) => {
    const page = await adminContext.newPage();
    await setLanguage(page, "en");
    await suppressWalkthroughDialogs(page);
    await openSidebar(page);
    await use(page);
  },
});

export { expect };
