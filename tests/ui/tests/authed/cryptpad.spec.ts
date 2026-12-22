import { setTimeout as delay } from "node:timers/promises";

import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";

import { expect, test } from "@fixtures/admin";
import { openUserBrowser, type UserBrowser } from "@helpers/cryptpad-browser";
import { enrollCryptPadUser } from "@helpers/cryptpad-enrollment";
import { gotoMtls, MTLS_BASE_URL, products } from "@helpers/deployment";
import { setLanguage, suppressWalkthroughDialogs } from "@helpers/seed";

type ProductData = { url: string; oidc_issuer: string };
type EnrolledBrowser = UserBrowser & { callsign: string };

const expectedDriveQuota = /out of\s+10\s*GB\b/i;

// Enrollment downloads private certificates, and edit links contain document keys.
test.use({ trace: "off", video: "off", screenshot: "off" });

async function retireUsers(
  browsers: UserBrowser[],
  callsigns: string[],
  admin: APIRequestContext,
): Promise<void> {
  const closed = await Promise.allSettled(
    browsers.map((browser) => browser.close()),
  );
  const retired = await Promise.allSettled(
    callsigns.map(async (callsign) => {
      const response = await admin.delete(
        `${MTLS_BASE_URL}/api/v1/people/${callsign}`,
      );
      // A partially enrolled callsign may not have reached the people directory.
      if (!response.ok() && response.status() !== 404) {
        throw new Error(
          `Could not retire test user ${callsign} (HTTP ${response.status()})`,
        );
      }
    }),
  );
  const failed = [...closed, ...retired].filter(
    (result) => result.status === "rejected",
  );
  if (failed.length)
    throw new AggregateError(
      failed.map((error): unknown => error.reason),
      "CryptPad test cleanup failed",
    );
}

async function openDrive(
  context: BrowserContext,
  data: ProductData,
): Promise<Page> {
  const guide = await context.newPage();
  await guide.goto("chrome://policy", { waitUntil: "domcontentloaded" });
  await expect(
    guide.getByText("AutoSelectCertificateForUrls", { exact: true }),
    "The native browser must load its client-certificate selection policy before opening the Deploy App",
  ).toBeVisible({ timeout: 5_000 });
  await setLanguage(guide, "en");
  await suppressWalkthroughDialogs(guide);
  await gotoMtls(guide, "/product/cryptpad");
  const open = guide.getByRole("link", { name: /Open CryptPad/ });
  await expect(open).toHaveAttribute("href", data.url);

  const drive =
    await test.step("Open CryptPad and verify its redirect to the platform Keycloak", async () => {
      const [popup] = await Promise.all([
        guide.waitForEvent("popup"),
        context.waitForEvent("request", {
          predicate: (req) => {
            const url = new URL(req.url());
            return (
              url.origin === new URL(data.oidc_issuer).origin &&
              url.pathname.endsWith("/protocol/openid-connect/auth")
            );
          },
          timeout: 60_000,
        }),
        open.click(),
      ]);
      return popup;
    });

  const confirm = drive.locator("#kc-x509-login-info #kc-login");
  await drive.addLocatorHandler(confirm, () => confirm.click());
  const quota = drive
    .frameLocator("#sbox-iframe")
    .locator(".cp-limit-usage-text");
  await expect(quota).toContainText(expectedDriveQuota, { timeout: 60_000 });
  await expect(drive).toHaveURL(
    (url) =>
      url.origin === new URL(data.url).origin && url.pathname === "/drive/",
  );
  return drive;
}

// Ask the drive to check the encrypted size. Cancel each accepted reservation
// before sending any file data.
async function checkUploadSize(drive: Page, bytes: number) {
  return drive.evaluate((size) => {
    type Uploads = {
      uploadStatus(
        data: { id: string; size: number },
        done: (error: string | null, pending: boolean) => void,
      ): void;
      uploadCancel(
        team: undefined,
        id: string,
        size: number,
        done: (error: string | null) => void,
      ): void;
    };
    const loader = window as Window & { require: (path: string) => Uploads };
    const uploads = loader.require("/common/cryptpad-common.js");
    const id = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return new Promise<string | null>((resolve, reject) => {
      uploads.uploadStatus({ id, size }, (error, pending) => {
        if (error) return resolve(error);
        if (pending) return reject(new Error("Unexpected pending upload"));
        uploads.uploadCancel(undefined, id, size, (cancelError) => {
          if (cancelError) reject(new Error(cancelError));
          else resolve(null);
        });
      });
    });
  }, bytes);
}

const editorFrame = (page: Page) => page.frameLocator("#sbox-iframe");

async function appendLine(editor: Page, text: string): Promise<void> {
  const frame = editorFrame(editor);
  const content = frame.locator(".CodeMirror-code[contenteditable=true]");
  // CryptPad locks CodeMirror until Netflux has rejoined the editing channel.
  await expect
    .poll(
      () =>
        frame.locator(".CodeMirror").evaluate((node) => {
          const editor = node as HTMLElement & {
            CodeMirror: { getOption(name: "readOnly"): boolean | string };
          };
          return editor.CodeMirror.getOption("readOnly");
        }),
      { timeout: 30_000 },
    )
    .toBe(false);
  await content.press("Control+End");
  await content.press("Enter");
  await content.pressSequentially(text);
  await expect(content).toContainText(text);
}

test("two enrolled users sign in, share an edit, and reopen their saved document", async ({
  adminContext,
  isMobile,
}) => {
  // eslint-disable-next-line playwright/no-skipped-test -- This suite also runs against deployments with selected products.
  test.skip(
    isMobile || !products().some((p) => p.shortname === "cryptpad"),
    "The keyboard collaboration scenario runs on desktop deployments with CryptPad",
  );
  test.setTimeout(240_000);
  const response = await adminContext.request.get(
    `${MTLS_BASE_URL}/api/v2/instructions/data/cryptpad`,
    { failOnStatusCode: true },
  );
  const { data } = (await response.json()) as { data: ProductData };
  const browsers: EnrolledBrowser[] = [];
  const callsigns: string[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const { callsign, pfx } = await enrollCryptPadUser(callsigns);
      browsers.push({ ...(await openUserBrowser(pfx, callsign)), callsign });
    }
    const [ownerDrive, bob] = await Promise.all(
      browsers.map(({ context }) => openDrive(context, data)),
    );
    const limit = 1024 ** 3;
    expect(await checkUploadSize(ownerDrive, limit - 1)).toBeNull();
    expect(await checkUploadSize(ownerDrive, limit)).toBeNull();
    expect(await checkUploadSize(ownerDrive, limit + 1)).toBe("TOO_LARGE");
    const driveFrame = editorFrame(ownerDrive);
    await driveFrame.locator(".cp-app-drive-new-ghost").click();
    const picker = driveFrame.locator("#cp-app-drive-new-ghost-dialog");
    for (const type of ["pad", "code", "slide"]) {
      await expect(picker.locator(`[data-type="${type}"]`)).toBeVisible();
    }
    await expect(
      picker.locator(
        '[data-type="doc"], [data-type="sheet"], [data-type="presentation"]',
      ),
    ).toHaveCount(0);
    const [alice] = await Promise.all([
      ownerDrive.context().waitForEvent("page"),
      picker.locator('[data-type="code"]').click(),
    ]);
    const aliceFrame = editorFrame(alice);
    const create = aliceFrame.locator(".cp-creation-create button");
    await alice.addLocatorHandler(create, () => create.click());
    await appendLine(alice, "First editor is here");
    const title = "Collaboration test document";
    await aliceFrame.locator(".cp-toolbar-title-value").click();
    const titleInput = aliceFrame.locator(".cp-toolbar-title-hoverable input");
    await titleInput.fill(title);
    await titleInput.press("Enter");
    await expect(aliceFrame.locator(".cp-toolbar-title-value")).toHaveText(
      title,
    );
    await ownerDrive.reload();
    await expect(driveFrame.getByText(title, { exact: true })).toBeVisible();
    await aliceFrame
      .getByRole("button", { name: "Share", exact: true })
      .click();
    const share = alice.frameLocator("#sbox-secure-iframe");
    await share.locator("label.cp-radio[for=cp-share-editable-true]").click();
    const preview = share.locator("#cp-share-link-preview");
    await expect
      .poll(async () => (await preview.inputValue()).includes("/edit/"))
      .toBe(true);
    const link = await preview.inputValue();
    await alice.keyboard.press("Escape");

    await bob.evaluate((url) => window.location.replace(url), link);
    const bobText = editorFrame(bob).locator(".CodeMirror-code");
    await expect(bobText).toContainText("First editor is here");
    await appendLine(bob, "Second editor is here");
    await expect(aliceFrame.locator(".CodeMirror-code")).toContainText(
      "Second editor is here",
    );
    // Both editing connections must have renewed at the ingress before this edit.
    await delay(61_000);
    await appendLine(alice, "Edit after certificate recheck");
    await expect(bobText).toContainText("Edit after certificate recheck");
    await alice.reload();
    await expect(aliceFrame.locator(".CodeMirror-code")).toContainText(
      "First editor is here",
    );
    await expect(aliceFrame.locator(".CodeMirror-code")).toContainText(
      "Second editor is here",
    );
    await alice.goto(new URL("/teams/", data.url).href);
    await aliceFrame.locator("div.cp-team-cat-create").click();
    await aliceFrame.locator("#cp-team-name").fill("Editors");
    await aliceFrame
      .locator(".cp-team-create")
      .getByRole("button", { name: "Create" })
      .click();
    await aliceFrame
      .locator(".cp-team-list-team")
      .filter({ hasText: "Editors" })
      .click();
    await expect(aliceFrame.locator(".cp-toolbar-title-value")).toContainText(
      "Editors",
    );
    const teamQuota = aliceFrame.locator(".cp-limit-usage-text");
    await expect(teamQuota).toContainText(expectedDriveQuota, {
      timeout: 30_000,
    });

    const roleChange = {
      data: { callsign: browsers[1].callsign },
      failOnStatusCode: true,
    };
    await adminContext.request.post(
      `${MTLS_BASE_URL}/api/v1/enrollment/promote`,
      roleChange,
    );
    try {
      await bob.goto(new URL("/admin/", data.url).href);
      await expect(
        editorFrame(bob).getByText("Only administrators can access this page"),
      ).toBeVisible();
    } finally {
      await adminContext.request.post(
        `${MTLS_BASE_URL}/api/v1/enrollment/demote`,
        roleChange,
      );
    }
  } finally {
    await retireUsers(browsers, callsigns, adminContext.request);
  }
});
