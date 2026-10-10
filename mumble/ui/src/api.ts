// The admin API, published by Traefik on rmui's own origin. The browser's client certificate identifies the
// caller, and mumblermapi refuses anyone who is not a Deploy App admin.
const BASE = "/ui/mumble/api/v1/admin";
const JSON_BODY = { "Content-Type": "application/json" };

export interface Channel {
  id: number;
  name: string;
  description: string;
  members: string[];
  children: Channel[];
}

export interface User {
  callsign: string;
  admin: boolean;
  revoked: boolean;
  voice_disabled: boolean;
  // Nets the callsign is connected to now; null when murmur-agent has not reported lately
  online: string[] | null;
}

// A TAK mission's net; subscribers are managed in TAK, not here
export interface Mission {
  name: string;
  members: string[];
}

// FastAPI's {"detail": "..."} reads better as just the sentence; null when the body has none
function detail(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      parsed &&
      typeof parsed === "object" &&
      "detail" in parsed &&
      typeof parsed.detail === "string"
    ) {
      return parsed.detail;
    }
  } catch {
    // not JSON
  }
  return null;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(BASE + path, init);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(detail(body) ?? `${response.status} ${body}`.trim());
  }
  const type = response.headers.get("content-type") ?? "";
  return (
    type.includes("json") ? response.json() : response.text()
  ) as Promise<T>;
}

const member = (channel: number, callsign: string) =>
  `/channels/${channel}/members/${encodeURIComponent(callsign)}`;

export const api = {
  channels: () => call<Channel[]>("/channels"),
  users: () => call<User[]>("/users"),
  missions: () => call<Mission[]>("/missions"),
  addChannel: (name: string, parent: number) =>
    call<{ id: number }>("/channels", {
      method: "POST",
      headers: JSON_BODY,
      body: JSON.stringify({ name, parent }),
    }),
  removeChannel: (id: number) =>
    call<null>(`/channels/${id}`, { method: "DELETE" }),
  addMember: (channel: number, callsign: string) =>
    call<null>(member(channel, callsign), { method: "PUT" }),
  removeMember: (channel: number, callsign: string) =>
    call<null>(member(channel, callsign), { method: "DELETE" }),
  setVoice: (callsign: string, enabled: boolean) =>
    call<null>(`/users/${encodeURIComponent(callsign)}/voice`, {
      method: "PUT",
      headers: JSON_BODY,
      body: JSON.stringify({ enabled }),
    }),
  exportPlan: () => call<string>("/channels/export"),
  importPlan: (yaml: string) =>
    call<{ created: number }>("/channels/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: yaml,
    }),
};
