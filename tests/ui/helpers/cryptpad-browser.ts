import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium, type BrowserContext } from "@playwright/test";

export type UserBrowser = {
  context: BrowserContext;
  close: () => Promise<void>;
};

// CryptPad's SharedWorker opens its own authenticated connection. Install the
// certificate in Chromium so the worker and pages use the same TLS identity.
export async function openUserBrowser(
  pfx: Buffer,
  callsign: string,
): Promise<UserBrowser> {
  const home = await mkdtemp(path.join(tmpdir(), "cryptpad-user-"));
  const removeProfile = () => rm(home, { recursive: true, force: true });
  try {
    const nss = path.join(home, ".pki", "nssdb");
    const database = `sql:${nss}`;
    const certificate = path.join(home, "user.pfx");
    const password = path.join(home, "pfx-password");
    await mkdir(nss, { recursive: true });
    await writeFile(certificate, pfx, { mode: 0o600 });
    await writeFile(password, callsign, { mode: 0o600 });
    execFileSync("certutil", ["-N", "--empty-password", "-d", database]);
    execFileSync("pk12util", [
      "-i",
      certificate,
      "-w",
      password,
      "-K",
      "",
      "-d",
      database,
    ]);
    const issuer = execFileSync("openssl", [
      "pkcs12",
      "-in",
      certificate,
      "-passin",
      `file:${password}`,
      "-cacerts",
      "-nokeys",
    ]);
    execFileSync(
      "certutil",
      ["-A", "-d", database, "-n", "Enrolling CA", "-t", "CT,,"],
      { input: issuer },
    );
    await Promise.all([rm(certificate), rm(password)]);
    const context = await chromium.launchPersistentContext(
      path.join(home, "profile"),
      {
        channel: "chromium",
        env: {
          ...process.env,
          HOME: home,
          XDG_CONFIG_HOME: path.join(home, ".config"),
        },
        locale: "en-US",
        viewport: { width: 1600, height: 900 },
      },
    );
    context.setDefaultTimeout(20_000);
    return {
      context,
      async close() {
        try {
          await context.close();
        } finally {
          await removeProfile();
        }
      },
    };
  } catch (error) {
    await removeProfile();
    throw error;
  }
}
