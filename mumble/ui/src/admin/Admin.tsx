import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";

import { api, type Channel, type Mission, type User } from "../api";
import { NS, RAW } from "../i18n";
import {
  AlertCircle,
  CheckCircle,
  CornerLeftUp,
  Download,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Upload,
  X,
} from "../icons";
import { deriveTree, type Derived } from "../paths";
import * as ui from "../ui";
import { MissionRow, NameForm, NetRow } from "./NetTree";
import type { Mode, Open, Run, TreeCtx } from "./types";
import { UsersList } from "./Users";

// How often presence, nets and missions are fetched again while the page is visible
const REFRESH_MS = 10_000;
const NOTICE_MS = 6_000;
// Larger plans start collapsed to the top level
const EXPAND_UP_TO = 30;
const TAB_KEY = "mumble.adminTab";

type Tab = "nets" | "users";

interface Data {
  channels: Channel[];
  users: User[];
  missions: Mission[];
}

interface Notice {
  kind: "error" | "ok";
  text: string;
}

function readTab(): Tab {
  try {
    return localStorage.getItem(TAB_KEY) === "users" ? "users" : "nets";
  } catch {
    return "nets";
  }
}

function saveTab(tab: Tab) {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    // storage blocked: the tab is simply not remembered
  }
}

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

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

// Plan import and export are rare, so they sit behind [⋯]
function MoreMenu({
  onImport,
  onExport,
}: {
  onImport: () => void;
  onExport: () => void;
}) {
  const { t } = useTranslation(NS);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div ref={wrap} className={ui.MENU_WRAP}>
      <button
        ref={trigger}
        type="button"
        className={ui.ICON_BTN}
        aria-label={t("admin.more")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal className={ui.ICON} />
      </button>
      {open && (
        <div role="menu" className={ui.MENU}>
          <button
            type="button"
            role="menuitem"
            autoFocus
            className={ui.MENU_ITEM}
            onClick={choose(onImport)}
          >
            <Upload className={ui.ICON} />
            {t("admin.importPlan")}
          </button>
          <button
            type="button"
            role="menuitem"
            className={ui.MENU_ITEM}
            onClick={choose(onExport)}
          >
            <Download className={ui.ICON} />
            {t("admin.exportPlan")}
          </button>
        </div>
      )}
    </div>
  );
}

function Toolbar({
  tab,
  pickTab,
  derived,
  users,
  query,
  setQuery,
  onAddNet,
  onImport,
  onExport,
}: {
  tab: Tab;
  pickTab: (tab: Tab) => void;
  derived: Derived | null;
  users: User[];
  query: string;
  setQuery: (query: string) => void;
  onAddNet: () => void;
  onImport: () => void;
  onExport: () => void;
}) {
  const { t } = useTranslation(NS);
  const active = users.filter((u) => !u.revoked);
  const online = active.filter((u) => u.online?.length).length;
  const tabs: [Tab, string][] = [
    ["nets", t("admin.tabNets")],
    ["users", t("admin.tabUsers")],
  ];
  return (
    <div className={ui.TOOLBAR}>
      <div
        role="tablist"
        className={ui.TABLIST}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            pickTab(tab === "nets" ? "users" : "nets");
          }
        }}
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            className={ui.cx(ui.TAB, tab === id ? ui.TAB_ON : ui.TAB_OFF)}
            onClick={() => pickTab(id)}
          >
            {label}
            {derived &&
              (id === "nets" ? (
                <span className={ui.TAB_COUNT}>
                  {derived.unitCount + derived.missions.length}
                </span>
              ) : derived.presenceKnown ? (
                <span
                  className={ui.TAB_COUNT}
                  aria-label={t("admin.onlineOfTotal", {
                    online,
                    total: active.length,
                  })}
                >
                  <span className={ui.DOT_ON} />
                  {online}/{active.length}
                </span>
              ) : (
                <span className={ui.TAB_COUNT}>{active.length}</span>
              ))}
          </button>
        ))}
      </div>
      <div className={ui.TOOLBAR_RIGHT}>
        <div className={ui.SEARCH_WRAP}>
          <Search className={ui.SEARCH_ICON} />
          <input
            type="text"
            enterKeyHint="search"
            className={ui.SEARCH_INPUT}
            value={query}
            placeholder={t("admin.search")}
            aria-label={t("admin.search")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
          />
          {query && (
            <button
              type="button"
              className={ui.SEARCH_CLEAR}
              aria-label={t("admin.clear")}
              onClick={() => setQuery("")}
            >
              <X className={ui.ICON} />
            </button>
          )}
        </div>
        {tab === "nets" && (
          <>
            <button
              type="button"
              className={ui.ICON_BTN}
              aria-label={t("admin.addNet")}
              onClick={onAddNet}
            >
              <Plus className={ui.ICON} />
            </button>
            <MoreMenu onImport={onImport} onExport={onExport} />
          </>
        )}
      </div>
    </div>
  );
}

function NoticeLine({
  notice,
  dismiss,
}: {
  notice: Notice;
  dismiss: () => void;
}) {
  const { t } = useTranslation(NS);
  const error = notice.kind === "error";
  const Icon = error ? AlertCircle : CheckCircle;
  return (
    <div
      role={error ? "alert" : "status"}
      className={ui.cx(ui.NOTICE, error ? ui.NOTICE_ERR : ui.NOTICE_OK)}
    >
      <Icon className={ui.NOTICE_ICON} />
      <p className={ui.NOTICE_TEXT}>{notice.text}</p>
      <button
        type="button"
        className={ui.NOTICE_X}
        aria-label={t("admin.dismiss")}
        onClick={dismiss}
      >
        <X className={ui.ICON} />
      </button>
    </div>
  );
}

function GroupHeading({
  label,
  count,
  online,
  known,
  testId,
}: {
  label: string;
  count: number;
  online: number;
  known: boolean;
  testId: string;
}) {
  const { t } = useTranslation(NS);
  return (
    <div className={ui.HEADING} data-testid={testId}>
      <span>
        {label} <span className={ui.NUM}>{count}</span>
      </span>
      {!known ? (
        <span>{t("admin.presenceUnknown")}</span>
      ) : online > 0 ? (
        <span
          className={ui.HEAD_ONLINE}
          aria-label={t("admin.onlineCount", { count: online })}
        >
          <span className={ui.DOT_ON} />
          {online}
        </span>
      ) : null}
    </div>
  );
}

function PhoneLegend() {
  const { t } = useTranslation(NS);
  return (
    <div className={ui.LEGEND}>
      <span className={ui.LEGEND_ITEM}>
        <Lock className={ui.ICON_META} />
        {t("admin.legendMembers")}
      </span>
      <span className={ui.LEGEND_ITEM}>
        <CornerLeftUp className={ui.ICON_META} />
        {t("admin.legendFollows")}
      </span>
      <span>{t("admin.legendOpen")}</span>
    </div>
  );
}

function NetsTab({
  data,
  derived,
  tree,
  query,
  topForm,
  closeTopForm,
  addTopNet,
  onAddNet,
  fileInput,
}: {
  data: Data;
  derived: Derived;
  tree: Omit<TreeCtx, "derived">;
  query: string;
  topForm: boolean;
  closeTopForm: () => void;
  addTopNet: (name: string) => Promise<boolean>;
  onAddNet: () => void;
  fileInput: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation(NS);
  const ctx: TreeCtx = { ...tree, derived };
  const q = query.trim();
  if (q && !derived.unitMatches && !derived.missionMatches) {
    return <p className={ui.NOMATCH}>{t("admin.noMatches", { q, ...RAW })}</p>;
  }
  const empty = !data.channels.length && !q;
  return (
    <>
      {empty && !topForm ? (
        <div className={ui.EMPTY}>
          {t("admin.empty")}
          <div className={ui.EMPTY_BTNS}>
            <button
              type="button"
              className={ui.cx(ui.BTN, ui.BTN_PRIMARY_V)}
              onClick={() => fileInput.current?.click()}
            >
              <Upload className={ui.ICON} />
              {t("admin.emptyImport")}
            </button>
            <button
              type="button"
              className={ui.cx(ui.BTN, ui.BTN_OUTLINE_V)}
              onClick={onAddNet}
            >
              <Plus className={ui.ICON} />
              {t("admin.addNet")}
            </button>
          </div>
        </div>
      ) : (
        (derived.unitMatches > 0 || topForm) && (
          <section>
            <GroupHeading
              label={t("admin.units")}
              count={derived.unitMatches}
              online={derived.unitsOnline}
              known={derived.presenceKnown}
              testId="units-heading"
            />
            {derived.unitMatches > 0 && <PhoneLegend />}
            {topForm && (
              <div className={ui.TOP_FORM_WRAP}>
                <NameForm
                  placeholder={t("admin.netName")}
                  busy={ctx.pending.has("add:0")}
                  onSubmit={addTopNet}
                  onCancel={closeTopForm}
                />
              </div>
            )}
            <ul>
              {derived.roots.map((node) => (
                <NetRow key={node.channel.id} node={node} ctx={ctx} />
              ))}
            </ul>
          </section>
        )
      )}
      {derived.missionMatches > 0 && (
        <section>
          <GroupHeading
            label={t("admin.missions")}
            count={derived.missionMatches}
            online={derived.missionsOnline}
            known={derived.presenceKnown}
            testId="missions-heading"
          />
          <ul>
            {derived.missions
              .filter((m) => m.match)
              .map((node) => (
                <MissionRow key={node.mission.name} node={node} ctx={ctx} />
              ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function Admin() {
  const { t } = useTranslation(NS);
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>(readTab);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open | null>(null);
  const [topForm, setTopForm] = useState(false);
  const [overrides, setOverrides] = useState<Map<number, boolean>>(
    () => new Map(),
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [reveal, setReveal] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // The notice's auto-clear timer, and a counter so a slow older load never overwrites a newer one
  const held = useRef<{ timer?: number; seq: number }>({ seq: 0 });

  const showNotice = useCallback((next: Notice | null) => {
    window.clearTimeout(held.current.timer);
    setNotice(next);
    if (next?.kind === "ok") {
      held.current.timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    }
  }, []);

  const fail = useCallback(
    (error: unknown) =>
      showNotice({
        kind: "error",
        text: t("admin.error", { message: messageOf(error), ...RAW }),
      }),
    [t, showNotice],
  );

  const load = useCallback(() => {
    const seq = ++held.current.seq;
    return Promise.all([api.channels(), api.users(), api.missions()]).then(
      ([channels, users, missions]) => {
        if (seq === held.current.seq) setData({ channels, users, missions });
      },
      fail,
    );
  }, [fail]);

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void load();
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    const timers = held.current;
    return () => window.clearTimeout(timers.timer);
  }, []);

  const run: Run = useCallback(
    async (key, call, onOk) => {
      setPending((keys) => new Set(keys).add(key));
      try {
        const result = await call();
        setNotice((current) => (current?.kind === "error" ? null : current));
        onOk?.(result);
        await load();
        return true;
      } catch (error) {
        fail(error);
        return false;
      } finally {
        setPending((keys) => {
          const next = new Set(keys);
          next.delete(key);
          return next;
        });
      }
    },
    [load, fail],
  );

  const derived = useMemo(
    () => data && deriveTree(data.channels, data.users, data.missions, query),
    [data, query],
  );

  const pickTab = (next: Tab) => {
    setTab(next);
    saveTab(next);
  };

  const openTopForm = () => {
    setOpen(null);
    setReveal(null);
    setTopForm(true);
  };

  const addTopNet = (name: string) =>
    run(
      "add:0",
      () => api.addChannel(name, 0),
      ({ id }) => {
        setTopForm(false);
        setOpen({ key: `u:${id}`, mode: "view" });
        setReveal(id);
      },
    );

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    void file
      .text()
      .then((yaml) =>
        run(
          "import",
          () => api.importPlan(yaml),
          ({ created }) =>
            showNotice({
              kind: "ok",
              text: t("admin.imported", { count: created }),
            }),
        ),
      )
      .catch(fail)
      .finally(() => {
        input.value = "";
      });
  };

  const onExport = () => void api.exportPlan().then(download, fail);

  const searching = query.trim() !== "";
  const expandAll = (derived?.unitCount ?? 0) <= EXPAND_UP_TO;
  const tree: Omit<TreeCtx, "derived"> = {
    users: data?.users ?? [],
    open,
    toggleOpen: (key) => {
      setTopForm(false);
      setReveal(null);
      setOpen((current) =>
        current?.key === key ? null : { key, mode: "view" },
      );
    },
    setMode: (mode: Mode) =>
      setOpen((current) => current && { ...current, mode }),
    close: () => setOpen(null),
    run,
    pending,
    searching,
    isExpanded: (id) => overrides.get(id) ?? expandAll,
    setExpanded: (id, expanded) =>
      setOverrides((current) => new Map(current).set(id, expanded)),
    reveal,
  };

  return (
    <div className={ui.ADMIN_WRAP}>
      <Toolbar
        tab={tab}
        pickTab={pickTab}
        derived={derived}
        users={data?.users ?? []}
        query={query}
        setQuery={setQuery}
        onAddNet={openTopForm}
        onImport={() => fileInput.current?.click()}
        onExport={onExport}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".yaml,.yml"
        className={ui.HIDDEN_INPUT}
        onChange={onFile}
      />
      {notice && (
        <NoticeLine notice={notice} dismiss={() => showNotice(null)} />
      )}
      {!data || !derived ? (
        <p className={ui.NOMATCH}>{t("admin.loading")}</p>
      ) : tab === "nets" ? (
        <NetsTab
          data={data}
          derived={derived}
          tree={tree}
          query={query}
          topForm={topForm}
          closeTopForm={() => setTopForm(false)}
          addTopNet={addTopNet}
          onAddNet={openTopForm}
          fileInput={fileInput}
        />
      ) : (
        <UsersList
          users={data.users}
          query={query}
          run={run}
          pending={pending}
        />
      )}
    </div>
  );
}
