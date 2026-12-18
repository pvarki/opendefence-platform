import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request, type RequestOptions } from "node:https";

import {
  BASE_URL,
  clientCertificates,
  inviteCode,
  MTLS_BASE_URL,
} from "@helpers/deployment";

// Keep invitation, approval, JWT and certificate bytes out of Playwright's reports.
function send(
  operation: string,
  url: URL,
  options: RequestOptions,
  data?: object,
): Promise<Buffer> {
  const body = data ? JSON.stringify(data) : undefined;
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        ...options,
        method: body ? "POST" : "GET",
        headers: {
          ...(body && { "Content-Type": "application/json" }),
          ...options.headers,
        },
      },
      (response) => {
        if (response.statusCode !== 200 && response.statusCode !== 201) {
          response.resume();
          reject(
            new Error(
              `${operation} returned HTTP ${response.statusCode ?? "unknown"}`,
            ),
          );
          return;
        }
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => resolve(Buffer.concat(chunks)));
        response.on("error", () =>
          reject(new Error(`${operation} response was interrupted`)),
        );
      },
    );
    req.setTimeout(25_000, () => req.destroy());
    req.on("error", () =>
      reject(new Error(`${operation} could not reach the deployment`)),
    );
    req.end(body);
  });
}

export async function enrollCryptPadUser(
  callsigns: string[],
): Promise<{ callsign: string; pfx: Buffer }> {
  const admin = clientCertificates[0];
  const ca = execFileSync(
    "openssl",
    ["pkcs12", "-in", admin.pfxPath, "-passin", "stdin", "-cacerts", "-nokeys"],
    { input: `${admin.passphrase}\n` },
  );
  const tls = { ca, allowPartialTrustChain: true };
  const callsign = `CP${randomBytes(4).toString("hex").toUpperCase()}`;
  callsigns.push(callsign);
  const submitted = await send(
    "Submit enrollment",
    new URL("/api/v1/enrollment/invitecode/enroll", BASE_URL),
    tls,
    {
      invite_code: inviteCode(),
      callsign,
    },
  );
  let ticket: { callsign: string; approvecode: string; jwt: string };
  try {
    ticket = JSON.parse(submitted.toString("utf8")) as typeof ticket;
    if (ticket.callsign !== callsign || !ticket.approvecode || !ticket.jwt)
      throw new Error();
  } catch {
    throw new Error("The enrollment response did not contain a valid ticket");
  }
  await send(
    "Approve enrollment",
    new URL("/api/v1/enrollment/accept", MTLS_BASE_URL),
    {
      ...tls,
      pfx: await readFile(admin.pfxPath),
      passphrase: admin.passphrase,
    },
    { callsign, approvecode: ticket.approvecode },
  );
  const pfx = await send(
    "Download enrolled certificate",
    new URL(`/api/v1/enduserpfx/${callsign}.pfx`, BASE_URL),
    {
      ...tls,
      headers: { Authorization: `Bearer ${ticket.jwt}` },
    },
  );
  return { callsign, pfx };
}
