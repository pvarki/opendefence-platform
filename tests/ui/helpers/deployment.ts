import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";

const TESTCERTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "testcerts",
);

export const BASE_URL = new URL(
  process.env.RM_BASE_URL || "https://localmaeher.dev.pvarki.fi",
).origin;

export const MTLS_BASE_URL = (() => {
  const url = new URL(BASE_URL);
  if (!url.hostname.startsWith("mtls.")) {
    url.hostname = `mtls.${url.hostname}`;
  }
  return url.origin;
})();

export function mtlsUrl(pathname: string): string {
  return new URL(pathname, MTLS_BASE_URL).toString();
}

export async function gotoMtls(page: Page, pathname: string): Promise<void> {
  await page.goto(mtlsUrl(pathname), { waitUntil: "domcontentloaded" });
}

const ADMIN_CALLSIGN = "PLAYWRIGHTADMIN";
const ADMIN_PFX = path.join(TESTCERTS_DIR, `${ADMIN_CALLSIGN}.pfx`);

if (!fs.existsSync(ADMIN_PFX)) {
  throw new Error(`${ADMIN_PFX} is missing. Run: task test:setup`);
}

export const FILES_BASE_URL = new URL(BASE_URL);
FILES_BASE_URL.hostname = `files.${FILES_BASE_URL.hostname}`;

export const clientCertificates = [
  BASE_URL,
  MTLS_BASE_URL,
  FILES_BASE_URL.origin,
].map((origin) => ({
  origin,
  pfxPath: ADMIN_PFX,
  passphrase: ADMIN_CALLSIGN,
}));

export type Product = {
  shortname: string;
  componentType: "component" | "markdown" | "link";
};

function fromGlobalSetup(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is unset, globalSetup did not run`);
  }
  return value;
}

export function inviteCode(): string {
  return fromGlobalSetup("RM_INVITE_CODE");
}

export function products(): Product[] {
  const raw = process.env.RM_PRODUCTS;
  return raw ? (JSON.parse(raw) as Product[]) : [];
}
