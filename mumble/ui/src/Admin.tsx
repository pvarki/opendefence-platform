import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, type Channel, type Mission, type User } from "./api";
import { NS } from "./i18n";

const BUTTON =
  "rounded-md px-3 py-1 text-sm bg-primary text-primary-foreground hover:bg-primary-light disabled:opacity-50";
const SECONDARY =
  "rounded-md px-3 py-1 text-sm bg-secondary text-secondary-foreground hover:bg-muted disabled:opacity-50";
const LINK = "text-sm text-destructive hover:underline";
const INPUT = "rounded-md border border-input bg-background px-2 py-1 text-sm";

type Run = (action: () => Promise<unknown>) => Promise<void>;

// How often presence and mission nets are fetched again while the page is open
const REFRESH_MS = 10_000;

function InNet({ path, users }: { path: string; users: User[] }) {
  const { t } = useTranslation(NS);
  const here = users.filter((user) => user.online?.includes(path));
  if (!here.length) return null;
  return (
    <div className="text-xs text-green-600">
      {t("admin.inNet", { callsigns: here.map((u) => u.callsign).join(", ") })}
    </div>
  );
}

function Presence({ user }: { user: User }) {
  const { t } = useTranslation(NS);
  if (user.online === null) {
    return (
      <span className="text-xs text-muted-foreground">
        {t("admin.statusUnknown")}
      </span>
    );
  }
  if (!user.online.length) {
    return (
      <span className="text-xs text-muted-foreground">
        {t("admin.offline")}
      </span>
    );
  }
  return (
    <span className="text-xs text-green-600">
      ● {t("admin.online", { nets: user.online.join(", ") })}
    </span>
  );
}

function NewNet({
  parent,
  label,
  run,
}: {
  parent: number;
  label: string;
  run: Run;
}) {
  const { t } = useTranslation(NS);
  const [name, setName] = useState("");
  const add = () =>
    run(() => api.addChannel(name.trim(), parent)).then(() => setName(""));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        className={INPUT}
        value={name}
        placeholder={t("admin.newNet")}
        onChange={(event) => setName(event.target.value)}
      />
      <button
        className={SECONDARY}
        disabled={!name.trim()}
        onClick={() => void add()}
      >
        {label}
      </button>
    </div>
  );
}

function Net({
  channel,
  path,
  users,
  inherited,
  run,
}: {
  channel: Channel;
  path: string;
  users: User[];
  inherited: boolean;
  run: Run;
}) {
  const { t } = useTranslation(NS);
  const [pick, setPick] = useState("");
  const restricted = channel.members.length > 0;
  const candidates = users.filter(
    (user) => !user.revoked && !channel.members.includes(user.callsign),
  );
  const access = restricted
    ? t("admin.membersOnly")
    : inherited
      ? t("admin.followsParent")
      : t("admin.open");
  const remove = () => {
    if (window.confirm(t("admin.confirmRemove", { name: channel.name }))) {
      void run(() => api.removeChannel(channel.id));
    }
  };
  const addMember = () =>
    run(() => api.addMember(channel.id, pick)).then(() => setPick(""));

  return (
    <li className="space-y-2">
      <div className="rounded-md border bg-card p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold">{channel.name}</span>
            {channel.description && (
              <span className="text-sm text-muted-foreground">
                {" "}
                {channel.description}
              </span>
            )}
            <div className="text-xs text-muted-foreground">{access}</div>
            <InNet path={path} users={users} />
          </div>
          <button className={LINK} onClick={remove}>
            {t("admin.remove")}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {channel.members.map((callsign) => (
            <span
              key={callsign}
              className="rounded-full bg-muted px-2 py-1 text-xs"
            >
              {callsign}{" "}
              <button
                aria-label={t("admin.removeMember", { callsign })}
                onClick={() =>
                  void run(() => api.removeMember(channel.id, callsign))
                }
              >
                ×
              </button>
            </span>
          ))}
          <select
            className={INPUT}
            value={pick}
            onChange={(event) => setPick(event.target.value)}
          >
            <option value="">{t("admin.chooseCallsign")}</option>
            {candidates.map((user) => (
              <option key={user.callsign} value={user.callsign}>
                {user.callsign}
              </option>
            ))}
          </select>
          <button
            className={SECONDARY}
            disabled={!pick}
            onClick={() => void addMember()}
          >
            {t("admin.addMember")}
          </button>
        </div>
        <NewNet parent={channel.id} label={t("admin.addSubnet")} run={run} />
      </div>
      {channel.children.length > 0 && (
        <ul className="ml-4 space-y-2">
          {channel.children.map((child) => (
            <Net
              key={child.id}
              channel={child}
              path={`${path}/${child.name}`}
              users={users}
              inherited={inherited || restricted}
              run={run}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function Missions({ missions, users }: { missions: Mission[]; users: User[] }) {
  const { t } = useTranslation(NS);
  const online = new Set(
    users.filter((u) => u.online?.length).map((u) => u.callsign),
  );
  return (
    <div className="space-y-2">
      <h2 className="text-xl font-semibold">{t("admin.missions")}</h2>
      <p className="text-sm text-muted-foreground">{t("admin.missionsHelp")}</p>
      {missions.length ? (
        <ul className="space-y-2">
          {missions.map((mission) => (
            <li
              key={mission.name}
              className="rounded-md border bg-card p-3 space-y-2"
            >
              <div>
                <span className="font-semibold">{mission.name}</span>
                <div className="text-xs text-muted-foreground">
                  {t("admin.subscribersOnly")}
                </div>
                <InNet path={`/Missions/${mission.name}`} users={users} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {mission.members.map((callsign) => (
                  <span
                    key={callsign}
                    className="rounded-full bg-muted px-2 py-1 text-xs"
                  >
                    {online.has(callsign) && (
                      <span className="text-green-600">● </span>
                    )}
                    {callsign}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("admin.noMissions")}</p>
      )}
    </div>
  );
}

const fetchAll = () =>
  Promise.all([api.channels(), api.users(), api.missions()]);

function download(yaml: string) {
  const url = URL.createObjectURL(
    new Blob([yaml], { type: "application/yaml" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "voice-channels.yaml";
  link.click();
  URL.revokeObjectURL(url);
}

export function Admin() {
  const { t } = useTranslation(NS);
  const [tree, setTree] = useState<Channel[] | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = useCallback(
    (error: unknown) =>
      setNotice(
        t("admin.error", {
          message: error instanceof Error ? error.message : String(error),
        }),
      ),
    [t],
  );
  const show = useCallback(
    ([channels, people, nets]: [Channel[], User[], Mission[]]) => {
      setTree(channels);
      setUsers(people);
      setMissions(nets);
    },
    [],
  );
  const reload = useCallback(() => fetchAll().then(show), [show]);
  const run: Run = useCallback(
    async (action) => {
      setBusy(true);
      setNotice("");
      try {
        await action();
        await reload();
      } catch (error) {
        fail(error);
      } finally {
        setBusy(false);
      }
    },
    [reload, fail],
  );

  useEffect(() => {
    fetchAll().then(show, fail);
    const timer = window.setInterval(
      () => fetchAll().then(show, fail),
      REFRESH_MS,
    );
    return () => window.clearInterval(timer);
  }, [show, fail]);

  const importPlan = async (file: File | undefined) => {
    if (!file) return;
    const yaml = await file.text();
    await run(async () => {
      const { created } = await api.importPlan(yaml);
      setNotice(t("admin.imported", { count: created }));
    });
  };

  return (
    <section className={`space-y-6 ${busy ? "opacity-50" : ""}`}>
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">{t("admin.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("admin.rules")}</p>
        {notice && <p className="rounded-md border p-3 text-sm">{notice}</p>}
      </div>
      {tree === null ? (
        <p className="text-sm text-muted-foreground">{t("admin.loading")}</p>
      ) : (
        <ul className="space-y-2">
          {tree.map((channel) => (
            <Net
              key={channel.id}
              channel={channel}
              path={`/Units/${channel.name}`}
              users={users}
              inherited={false}
              run={run}
            />
          ))}
        </ul>
      )}
      <NewNet parent={0} label={t("admin.addNet")} run={run} />

      <Missions missions={missions} users={users} />

      <div className="space-y-2">
        <h2 className="text-xl font-semibold">{t("admin.users")}</h2>
        <ul className="space-y-2">
          {users.map((user) => (
            <li
              key={user.callsign}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card p-2"
            >
              <span>
                <span className="font-medium">{user.callsign}</span>{" "}
                {user.admin && (
                  <span className="text-xs text-muted-foreground">
                    {t("admin.adminBadge")}
                  </span>
                )}{" "}
                {user.revoked && (
                  <span className="text-xs text-destructive">
                    {t("admin.revoked")}
                  </span>
                )}
                <div>
                  <Presence user={user} />
                </div>
              </span>
              {!user.revoked && (
                <span className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">
                    {user.voice_disabled
                      ? t("admin.voiceOff")
                      : t("admin.voiceOn")}
                  </span>
                  <button
                    className={SECONDARY}
                    onClick={() =>
                      void run(() =>
                        api.setVoice(user.callsign, user.voice_disabled),
                      )
                    }
                  >
                    {user.voice_disabled
                      ? t("admin.turnOn")
                      : t("admin.turnOff")}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h2 className="text-xl font-semibold">{t("admin.plan")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={BUTTON}
            onClick={() => void api.exportPlan().then(download, fail)}
          >
            {t("admin.export")}
          </button>
          <label className={`${SECONDARY} cursor-pointer`}>
            {t("admin.import")}
            <input
              type="file"
              accept=".yaml,.yml"
              hidden
              onChange={(event) => void importPlan(event.target.files?.[0])}
            />
          </label>
        </div>
      </div>
    </section>
  );
}
