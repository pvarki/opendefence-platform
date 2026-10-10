import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { api } from "../api";
import { NS, RAW } from "../i18n";
import {
  ChevronRight,
  CornerLeftUp,
  Flag,
  Loader,
  Lock,
  Plus,
  Trash,
  Users,
  X,
} from "../icons";
import {
  focusAfterRemove,
  pathLabel,
  type MissionNode,
  type NetNode,
  type Rule,
} from "../paths";
import * as ui from "../ui";
import { MemberPicker } from "./MemberPicker";
import type { Mode, TreeCtx } from "./types";

// The rule in one sentence, naming the nets that restrict it
export function ruleSentence(t: TFunction, rule: Rule): string {
  switch (rule.kind) {
    case "members":
      return t("admin.accessMembers");
    case "membersPlus":
      return t("admin.accessMembersPlus", {
        count: rule.nets.length,
        nets: rule.nets.join(", "),
        ...RAW,
      });
    case "follows":
      return t("admin.accessSameAs", { net: rule.net, ...RAW });
    case "open":
      return t("admin.accessOpen");
  }
}

// Esc anywhere inside an open row closes it, unless an inner field or confirmation took the key first
function escCloses(event: KeyboardEvent, isOpen: boolean, close: () => void) {
  if (event.key === "Escape" && isOpen) {
    event.stopPropagation();
    close();
  }
}

function AccessMark({ rule, count }: { rule: Rule; count: number }) {
  const { t } = useTranslation(NS);
  const sentence = ruleSentence(t, rule);
  if (rule.kind === "members" || rule.kind === "membersPlus") {
    const label = `${sentence}, ${t("admin.memberCount", { count })}`;
    return (
      <span className={ui.ACC_MEMBERS} title={sentence} aria-label={label}>
        <Lock className={ui.ICON_META} />
        <span className={ui.ACC_WORD}>{t("admin.rowMembers")}</span>
        {count}
      </span>
    );
  }
  if (rule.kind === "follows") {
    return (
      <span className={ui.ACC_FOLLOWS} title={sentence} aria-label={sentence}>
        <CornerLeftUp className={ui.ICON_META} />
        <span className={ui.ACC_WORD}>
          {t("admin.rowFollows", { net: rule.net, ...RAW })}
        </span>
      </span>
    );
  }
  return null;
}

// Always rendered, so the green counts line up in one column
function OnlineCell({ count, known }: { count: number; known: boolean }) {
  const { t } = useTranslation(NS);
  const show = known && count > 0;
  return (
    <span
      className={ui.CELL_ONLINE}
      aria-label={show ? t("admin.onlineCount", { count }) : undefined}
    >
      {show && (
        <>
          <span className={ui.DOT_ON} />
          {count}
        </>
      )}
    </span>
  );
}

function InNet({ callsigns }: { callsigns: string[] }) {
  const { t } = useTranslation(NS);
  if (!callsigns.length) return null;
  return (
    <p className={ui.INNET}>
      <span className={ui.DOT_ON} />
      {t("admin.inNetNow")}
      <span className={ui.INNET_WHO}>{callsigns.join(", ")}</span>
    </p>
  );
}

function AccessLine({ rule }: { rule: Rule }) {
  const { t } = useTranslation(NS);
  const Icon =
    rule.kind === "follows" ? CornerLeftUp : rule.kind === "open" ? null : Lock;
  return (
    <p className={ui.ACCESS_LINE}>
      {Icon && <Icon className={ui.ACCESS_ICON} />}
      {ruleSentence(t, rule)}
    </p>
  );
}

// Replaces window.confirm; the safe choice, Peruuta, has focus
export function InlineConfirm({
  text,
  busy,
  onCancel,
  onConfirm,
}: {
  text: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation(NS);
  const id = useId();
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      className={ui.CONFIRM}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <p id={id} className={ui.CONFIRM_TEXT}>
        {text}
      </p>
      <button
        type="button"
        autoFocus
        className={ui.cx(ui.BTN_SM, ui.SM_GHOST, ui.CONFIRM_CANCEL)}
        onClick={onCancel}
      >
        {t("admin.cancel")}
      </button>
      <button
        type="button"
        className={ui.cx(ui.BTN_SM, ui.SM_DANGER)}
        aria-disabled={busy || undefined}
        onClick={onConfirm}
      >
        {t("admin.remove")}
      </button>
    </div>
  );
}

// Adds are keyed per name, so several can be in flight; the form only shows that one is
export function adding(pending: Set<string>, parent: number): boolean {
  return [...pending].some((key) => key.startsWith(`add:${parent}:`));
}

// A new top-level net or sub-net. Stays open after a success so the next squad is one more Enter.
export function NameForm({
  placeholder,
  busy,
  onSubmit,
  onCancel,
}: {
  placeholder: string;
  busy: boolean;
  onSubmit: (name: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useTranslation(NS);
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ready = name.trim() !== "";
  // The field empties at once, so the next squad can be typed while this one is still being saved;
  // a failed name comes back unless something new has been typed meanwhile.
  const submit = () => {
    const sent = name.trim();
    if (!sent) return;
    setName("");
    input.current?.focus();
    void onSubmit(sent).then((ok) => {
      if (!ok) setName((current) => (current === "" ? sent : current));
    });
  };
  return (
    <div className={ui.FORM}>
      <input
        ref={input}
        autoFocus
        type="text"
        className={ui.INPUT_SM}
        value={name}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      {ready ? (
        <button
          type="button"
          className={ui.cx(ui.BTN_SM, ui.SM_PRIMARY)}
          onClick={submit}
        >
          {busy && <Loader className={ui.LOADER} />}
          {t("admin.add")}
        </button>
      ) : (
        <button type="button" className={ui.SM_INERT} aria-disabled="true">
          {t("admin.add")}
        </button>
      )}
      <button
        type="button"
        className={ui.ICON_BTN_GHOST}
        aria-label={t("admin.cancel")}
        onClick={onCancel}
      >
        <X className={ui.ICON} />
      </button>
    </div>
  );
}

function NetPanel({
  node,
  ctx,
  mode,
  back,
}: {
  node: NetNode;
  ctx: TreeCtx;
  mode: Mode;
  back: () => void;
}) {
  const { t } = useTranslation(NS);
  const { channel } = node;
  const id = channel.id;
  const members = [...channel.members].sort((a, b) => a.localeCompare(b));
  const revoked = new Set(
    ctx.users.filter((u) => u.revoked).map((u) => u.callsign),
  );
  const last = typeof mode === "object" ? mode.last : null;
  const memberKey = (callsign: string) => `mem:${id}:${callsign}`;
  const chips = useRef<HTMLDivElement>(null);
  // After a chip's x removes it, focus moves to the next chip's x, or to '+ Jäsen'
  const refocus = useRef<{ callsign: string; index: number } | null>(null);

  useEffect(() => {
    const want = refocus.current;
    if (!want || channel.members.includes(want.callsign)) return;
    refocus.current = null;
    const buttons = chips.current?.querySelectorAll("button");
    if (buttons?.length) {
      buttons[Math.min(want.index, buttons.length - 1)].focus();
    }
  });

  const removeMember = (callsign: string) => {
    if (members.length > 1) {
      refocus.current = { callsign, index: members.indexOf(callsign) };
      void ctx
        .run(memberKey(callsign), () => api.removeMember(id, callsign))
        .then((ok) => {
          if (!ok) refocus.current = null;
        });
    } else {
      ctx.setMode({ last: callsign });
    }
  };

  const removeText = [
    node.descendants
      ? t("admin.confirmRemoveTree", {
          name: channel.name,
          count: node.descendants,
          ...RAW,
        })
      : t("admin.confirmRemove", { name: channel.name, ...RAW }),
    node.subtreeOnline && t("admin.movesOut"),
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={ui.PANEL} data-testid="net-panel">
      {channel.description && (
        <p className={ui.PANEL_DESC}>{channel.description}</p>
      )}
      <AccessLine rule={node.rule} />
      {last !== null ? (
        <InlineConfirm
          text={
            node.restrictedAbove === null
              ? t("admin.lastMemberOpen", { callsign: last, ...RAW })
              : t("admin.lastMemberFollows", {
                  callsign: last,
                  net: node.restrictedAbove,
                  ...RAW,
                })
          }
          busy={ctx.pending.has(memberKey(last))}
          onCancel={back}
          onConfirm={() =>
            void ctx.run(
              memberKey(last),
              () => api.removeMember(id, last),
              back,
            )
          }
        />
      ) : (
        <div ref={chips} className={ui.CHIPS_ROW}>
          {members.map((callsign) => {
            const where = ctx.derived.whereOnline.get(callsign);
            const gone = revoked.has(callsign);
            return (
              <span
                key={callsign}
                className={ui.cx(ui.CHIP_X, gone && ui.CHIP_DIM)}
                title={
                  gone ? t("admin.revoked") : where?.map(pathLabel).join(", ")
                }
              >
                {where && (
                  <>
                    <span className={ui.DOT_ON} />
                    <span className={ui.SR}>{t("admin.isOnline")}</span>
                  </>
                )}
                <span className={ui.CHIP_TEXT}>{callsign}</span>
                <button
                  type="button"
                  className={ui.CHIP_X_BTN}
                  aria-label={t("admin.removeMember", { callsign, ...RAW })}
                  aria-disabled={
                    ctx.pending.has(memberKey(callsign)) || undefined
                  }
                  onClick={() => removeMember(callsign)}
                >
                  <X className={ui.ICON_META} />
                </button>
              </span>
            );
          })}
          {mode !== "picker" && (
            <button
              type="button"
              className={ui.CHIP_ADD}
              onClick={() => ctx.setMode("picker")}
            >
              <Plus className={ui.ICON_META} />
              {t("admin.addMember")}
            </button>
          )}
        </div>
      )}
      {mode === "picker" && (
        <MemberPicker node={node} ctx={ctx} onClose={back} />
      )}
      <InNet callsigns={node.online} />
      {mode === "view" && (
        <div className={ui.FOOTER}>
          <button
            type="button"
            className={ui.cx(ui.LINK_BTN, ui.LINK_MUTED)}
            onClick={() => ctx.setMode("subnet")}
          >
            <Plus className={ui.ICON_META} />
            {t("admin.addSubnet")}
          </button>
          <button
            type="button"
            className={ui.cx(ui.LINK_BTN, ui.LINK_DANGER)}
            onClick={() => ctx.setMode("remove")}
          >
            <Trash className={ui.cx(ui.ICON_META, ui.LINK_DANGER_ICON)} />
            {t("admin.removeNet")}
          </button>
        </div>
      )}
      {mode === "subnet" && (
        <div className={ui.FOOTER_BLOCK}>
          <NameForm
            placeholder={t("admin.subnetName")}
            busy={adding(ctx.pending, id)}
            onCancel={back}
            onSubmit={(name) =>
              ctx.run(
                `add:${id}:${name}`,
                () => api.addChannel(name, id),
                () => ctx.setExpanded(id, true),
              )
            }
          />
        </div>
      )}
      {mode === "remove" && (
        <div className={ui.FOOTER_BLOCK}>
          <InlineConfirm
            text={removeText}
            busy={ctx.pending.has(`rm:${id}`)}
            onCancel={back}
            onConfirm={() =>
              void ctx.run(
                `rm:${id}`,
                () => api.removeChannel(id),
                () => {
                  ctx.focusRow(focusAfterRemove(node, ctx.derived.roots));
                  ctx.close();
                },
              )
            }
          />
        </div>
      )}
    </div>
  );
}

export function NetRow({ node, ctx }: { node: NetNode; ctx: TreeCtx }) {
  const { t } = useTranslation(NS);
  const main = useRef<HTMLButtonElement>(null);
  const { channel } = node;
  const key = `u:${channel.id}`;
  const open = ctx.open?.key === key ? ctx.open : null;
  const expanded = ctx.searching || ctx.isExpanded(channel.id);
  const children = node.children.filter((c) => c.visible);
  const nameId = useId();

  // Runs after every render, so the row asked for takes focus as soon as it exists
  useEffect(() => {
    if (main.current && ctx.takeFocus(channel.id)) main.current.focus();
  });

  if (!node.visible) return null;

  const closeHere = () => {
    ctx.close();
    main.current?.focus();
  };
  // Back to the plain open net, with focus on its row so the next Esc closes it
  const back = () => {
    ctx.setMode("view");
    main.current?.focus();
  };

  return (
    <li
      className={ui.LI}
      data-testid={`net-${channel.name}`}
      onKeyDown={(event) => escCloses(event, open !== null, closeHere)}
    >
      {/* Only the net itself is shaded while open, not its sub-nets */}
      <div className={ui.cx(ui.LI, open && ui.LI_OPEN)}>
        <div className={ui.cx(ui.ROW, !node.match && ui.ROW_CONTEXT)}>
          {channel.children.length > 0 && !ctx.searching ? (
            <button
              type="button"
              className={ui.CHEVRON}
              aria-expanded={expanded}
              aria-label={t(
                expanded ? "admin.hideSubnets" : "admin.showSubnets",
              )}
              aria-describedby={nameId}
              onClick={() => ctx.setExpanded(channel.id, !expanded)}
            >
              <ChevronRight
                className={ui.cx(ui.CHEVRON_SVG, expanded && ui.CHEVRON_OPEN)}
              />
            </button>
          ) : (
            <span className={ui.SPACER} />
          )}
          <button
            ref={main}
            type="button"
            className={ui.ROW_MAIN}
            data-testid="row"
            aria-expanded={open !== null}
            onClick={() => ctx.toggleOpen(key)}
          >
            <span id={nameId} className={ui.NAME} title={channel.name}>
              {channel.name}
            </span>
            {/* While open, the panel shows the description in full */}
            <span
              className={ui.DESC}
              title={(!open && channel.description) || undefined}
            >
              {!open && channel.description}
            </span>
            <span className={ui.META}>
              <AccessMark rule={node.rule} count={channel.members.length} />
              <OnlineCell
                count={node.online.length}
                known={ctx.derived.presenceKnown}
              />
            </span>
          </button>
        </div>
        {open && (
          <NetPanel node={node} ctx={ctx} mode={open.mode} back={back} />
        )}
      </div>
      {expanded && children.length > 0 && (
        <ul className={ui.UL_CHILDREN}>
          {children.map((child) => (
            <NetRow key={child.channel.id} node={child} ctx={ctx} />
          ))}
        </ul>
      )}
    </li>
  );
}

// Read-only: subscribers are managed in ATAK Data Sync
export function MissionRow({ node, ctx }: { node: MissionNode; ctx: TreeCtx }) {
  const { t } = useTranslation(NS);
  const main = useRef<HTMLButtonElement>(null);
  const { name } = node.mission;
  const key = `m:${name}`;
  const isOpen = ctx.open?.key === key;
  const closeHere = () => {
    ctx.close();
    main.current?.focus();
  };
  return (
    <li
      className={ui.cx(ui.LI, isOpen && ui.LI_OPEN)}
      data-testid={`mission-${name}`}
      onKeyDown={(event) => escCloses(event, isOpen, closeHere)}
    >
      <div className={ui.ROW}>
        <span className={ui.SPACER} />
        <button
          ref={main}
          type="button"
          className={ui.ROW_MAIN}
          data-testid="row"
          aria-expanded={isOpen}
          onClick={() => ctx.toggleOpen(key)}
        >
          <Flag className={ui.FLAG} />
          <span className={ui.NAME} title={name}>
            {name}
          </span>
          <span className={ui.DESC} />
          <span className={ui.META}>
            <span className={ui.ACC_FOLLOWS}>
              <Users className={ui.ICON_META} />
              <span className={ui.ACC_WORD}>{t("admin.rowSubscribers")}</span>
              {node.subscribers.length}
            </span>
            <OnlineCell
              count={node.online.length}
              known={ctx.derived.presenceKnown}
            />
          </span>
        </button>
      </div>
      {isOpen && (
        <div className={ui.PANEL} data-testid="mission-panel">
          <p className={ui.ACCESS_LINE}>
            <Flag className={ui.ACCESS_ICON} />
            {t("admin.accessMission")}
          </p>
          <div className={ui.CHIPS_ROW}>
            {node.subscribers.map((s) => (
              <span
                key={s.callsign}
                className={ui.cx(ui.CHIP, !s.known && ui.CHIP_DIM)}
                title={
                  s.known
                    ? ctx.derived.whereOnline
                        .get(s.callsign)
                        ?.map(pathLabel)
                        .join(", ")
                    : t("admin.notUser")
                }
              >
                {s.online && (
                  <>
                    <span className={ui.DOT_ON} />
                    <span className={ui.SR}>{t("admin.isOnline")}</span>
                  </>
                )}
                {s.callsign}
              </span>
            ))}
          </div>
          <InNet callsigns={node.online} />
        </div>
      )}
    </li>
  );
}
