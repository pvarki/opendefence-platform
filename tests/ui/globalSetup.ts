import { request } from "@playwright/test";

import {
  BASE_URL,
  MTLS_BASE_URL,
  clientCertificates,
  type Product,
} from "@helpers/deployment";

type ProductDescription = {
  shortname: string;
  component: { type: Product["componentType"] };
};

/**
 * Mints the throwaway state the specs need, using the admin client certificate as the
 * only credential. Published through process.env so workers inherit it; nothing is
 * written to disk, so there is no stale state between runs.
 */
export default async function globalSetup(): Promise<void> {
  const api = await request.newContext({
    clientCertificates,
    ignoreHTTPSErrors: true,
    failOnStatusCode: true,
  });

  // Reusable, unlike the single-use admin login codes, so specs can redeem it repeatedly.
  const invite = await api.post(
    `${MTLS_BASE_URL}/api/v1/enrollment/invitecode/create`,
  );
  const { invite_code: inviteCode } = (await invite.json()) as {
    invite_code: string;
  };

  const descriptions = (await (
    await api.get(`${BASE_URL}/api/v2/descriptions/en`)
  ).json()) as ProductDescription[];
  const products: Product[] = descriptions.map(({ shortname, component }) => ({
    shortname,
    componentType: component.type,
  }));
  if (products.length === 0) {
    throw new Error(
      "No integrations are registered, so the product specs would silently cover nothing",
    );
  }

  process.env.RM_INVITE_CODE = inviteCode;
  process.env.RM_PRODUCTS = JSON.stringify(products);

  await api.dispose();
  console.log(
    `Invite code ${inviteCode}, products: ${products.map((p) => p.shortname).join(", ")}`,
  );
}
