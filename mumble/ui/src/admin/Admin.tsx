import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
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
import { MissionRow, NameForm, NetRow, adding } from "./NetTree";
import type { Mode, Open, Run, TreeCtx } from "./types";
import { UsersList } from "./Users";

// How often presence, nets and missions are fetched again while the page is visible
const REFRESH_MS = 10_000;
const NOTICE_MS = 6_000;
// Larger plans start collapsed to the top level
const EXPAND_UP_TO = 30;
const TAB_KEY = "mumble.adminTab";
const FOLDS_KEY = "mumble.folds";

type Tab = "nets" | "users";
type TabIds = Record<Tab | "panel", string>;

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

// The admin's fold choices by channel id, in this browser only; anything malformed is ignored
function readFolds(): Map<number, boolean> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? "{}");
    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      Object.values(raw).every((v) => typeof v === "boolean")
    ) {
      return new Map(
        Object.entries(raw as Record<string, boolean>).map(([id, open]) => [
          Number(id),
          open,
        ]),
      );
    }
  } catch {
    // storage blocked or not JSON: folds live in memory only
  }
  return new Map();
}

function saveFolds(folds: Map<number, boolean>) {
  try {
    localStorage.setItem(FOLDS_KEY, JSON.stringify(Object.fromEntries(folds)));
  } catch {
    // storage blocked: folds live in memory only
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

  // Arrow keys, Home and End move between the items, as in any menu
  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]"),
    );
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next].focus();
  };

  return (
    <div
      ref={wrap}
      className={ui.MENU_WRAP}
      onBlur={(event) => {
        if (!wrap.current?.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={ui.ICON_BTN}
        title={t("admin.more")}
        aria-label={t("admin.more")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal className={ui.ICON} />
      </button>
      {open && (
        <div role="menu" className={ui.MENU} onKeyDown={onMenuKey}>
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
  ids,
  derived,
  users,
  query,
  setQuery,
  addButton,
  onAddNet,
  onImport,
  onExport,
}: {
  tab: Tab;
  pickTab: (tab: Tab) => void;
  ids: TabIds;
  derived: Derived | null;
  users: User[];
  query: string;
  setQuery: (query: string) => void;
  addButton: RefObject<HTMLButtonElement>;
  onAddNet: () => void;
  onImport: () => void;
  onExport: () => void;
}) {
  const { t } = useTranslation(NS);
  const tabButtons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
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
          const other: Tab = tab === "nets" ? "users" : "nets";
          const next = (
            {
              ArrowLeft: other,
              ArrowRight: other,
              Home: "nets",
              End: "users",
            } as Record<string, Tab>
          )[event.key];
          if (!next) return;
          event.preventDefault();
          pickTab(next);
          tabButtons.current[next]?.focus();
        }}
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            ref={(button) => {
              tabButtons.current[id] = button;
            }}
            id={ids[id]}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={ids.panel}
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
            className={ui.cx(
              ui.SEARCH_INPUT,
              query ? ui.SEARCH_FILLED : ui.SEARCH_EMPTY,
            )}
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
              ref={addButton}
              type="button"
              className={ui.ICON_BTN}
              title={t("admin.addNet")}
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
      <Icon className={ui.cx(ui.NOTICE_ICON, error && ui.NOTICE_ICON_ERR)} />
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
      <span role="heading" aria-level={2}>
        {label} <span className={ui.NUM}>{count}</span>
      </span>
      {!known ? (
        <span>{t("admin.presenceUnknown")}</span>
      ) : online > 0 ? (
        <span className={ui.HEAD_ONLINE}>
          <span className={ui.DOT_ON} aria-hidden="true" />
          <span aria-hidden="true">{online}</span>
          <span className={ui.SR}>
            {t("admin.onlineCount", { count: online })}
          </span>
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
                  busy={adding(ctx.pending, 0)}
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
  const [overrides, setOverrides] = useState<Map<number, boolean>>(readFolds);
  // The folds as last written, so a fold made while a sub-net add was in flight is not undone by it
  const folds = useRef(overrides);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  // Busy controls stay focusable, so a second press must be refused here rather than by the browser
  const inFlight = useRef(new Set<string>());
  // The row asked to take focus; consumed once by that row
  const focusTarget = useRef<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  const ids: TabIds = {
    nets: `${baseId}-nets`,
    users: `${baseId}-users`,
    panel: `${baseId}-panel`,
  };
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
      if (inFlight.current.has(key)) return false;
      inFlight.current.add(key);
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
        inFlight.current.delete(key);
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

  const focusRow = (id: number | null) => {
    focusTarget.current = id;
  };

  const pickTab = (next: Tab) => {
    focusRow(null);
    setTab(next);
    saveTab(next);
  };

  const search = (next: string) => {
    focusRow(null);
    setQuery(next);
  };

  // The search would hide the form behind 'Ei osumia' and filter out the new net, so it is cleared first
  const openTopForm = () => {
    search("");
    setOpen(null);
    setTopForm(true);
  };

  const closeTopForm = () => {
    setTopForm(false);
    addButton.current?.focus();
  };

  const addTopNet = (name: string) =>
    run(
      `add:0:${name}`,
      () => api.addChannel(name, 0),
      ({ id }) => {
        setTopForm(false);
        setOpen({ key: `u:${id}`, mode: "view" });
        focusRow(id);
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
  const setExpanded = (id: number, expanded: boolean) => {
    // Ids that left the tree are pruned on every write
    const next = new Map(
      [...folds.current].filter(([known]) => derived?.byId.has(known)),
    ).set(id, expanded);
    folds.current = next;
    setOverrides(next);
    saveFolds(next);
  };
  const tree: Omit<TreeCtx, "derived"> = {
    users: data?.users ?? [],
    open,
    toggleOpen: (key) => {
      setTopForm(false);
      focusRow(null);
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
    setExpanded,
    focusRow,
    takeFocus: (id) => {
      if (focusTarget.current !== id) return false;
      focusTarget.current = null;
      return true;
    },
  };

  return (
    <div className={ui.ADMIN_WRAP}>
      <Toolbar
        tab={tab}
        pickTab={pickTab}
        ids={ids}
        derived={derived}
        users={data?.users ?? []}
        query={query}
        setQuery={search}
        addButton={addButton}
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
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids[tab]}>
        {!data || !derived ? (
          <p className={ui.NOMATCH}>{t("admin.loading")}</p>
        ) : tab === "nets" ? (
          <NetsTab
            data={data}
            derived={derived}
            tree={tree}
            query={query}
            topForm={topForm}
            closeTopForm={closeTopForm}
            addTopNet={addTopNet}
            onAddNet={openTopForm}
            fileInput={fileInput}
          />
        ) : (
          <UsersList
            users={data.users}
            query={query}
            known={derived.presenceKnown}
            run={run}
            pending={pending}
          />
        )}
      </div>
    </div>
  );
}
