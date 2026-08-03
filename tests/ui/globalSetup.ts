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

export default async function globalSetup(): Promise<void> {
  const api = await request.newContext({
    clientCertificates,
    ignoreHTTPSErrors: true,
  });

  try {
    const inviteUrl = `${MTLS_BASE_URL}/api/v1/enrollment/invitecode/create`;
    const inviteResponse = await api.post(inviteUrl);
    if (!inviteResponse.ok()) {
      throw new Error(
        `POST ${inviteUrl} failed (${inviteResponse.status()}): ${await inviteResponse.text()}`,
      );
    }
    const { invite_code: inviteCode } = (await inviteResponse.json()) as {
      invite_code?: string;
    };
    if (!inviteCode) {
      throw new Error(`No invite_code in the response from ${inviteUrl}`);
    }

    const descriptionsUrl = `${BASE_URL}/api/v2/descriptions/en`;
    const descriptionsResponse = await api.get(descriptionsUrl);
    if (!descriptionsResponse.ok()) {
      throw new Error(
        `GET ${descriptionsUrl} failed (${descriptionsResponse.status()})`,
      );
    }
    const descriptions =
      (await descriptionsResponse.json()) as ProductDescription[];
    const products: Product[] = descriptions.map((description) => ({
      shortname: description.shortname,
      componentType: description.component.type,
    }));
    if (products.length === 0) {
      throw new Error(
        `No integrations registered at ${descriptionsUrl}, the product specs would silently cover nothing`,
      );
    }

    process.env.RM_INVITE_CODE = inviteCode;
    process.env.RM_PRODUCTS = JSON.stringify(products);

    console.log(
      `Invite code ${inviteCode}, products: ${products.map((p) => p.shortname).join(", ")}`,
    );
  } finally {
    await api.dispose();
  }
}
