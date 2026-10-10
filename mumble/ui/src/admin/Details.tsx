import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api, type Access, type ChannelEdit } from "../api";
import { NS, RAW } from "../i18n";
import {
  ArrowLeft,
  CornerLeftUp,
  Flag,
  Loader,
  Lock,
  Pencil,
  Plus,
  Trash,
  X,
} from "../icons";
import {
  ancestors,
  focusAfterRemove,
  pathLabel,
  type MissionNode,
  type NetNode,
  type Rule,
} from "../paths";
import * as ui from "../ui";
import { MemberPicker } from "./MemberPicker";
import { InlineConfirm, NameForm, adding, ruleSentence } from "./NetTree";
import type { Mode, TreeCtx } from "./types";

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

const CHOICES: [Access, string][] = [
  ["open", "admin.choiceOpen"],
  ["invite", "admin.choiceInvite"],
  ["inherit", "admin.choiceInherit"],
];

// Open, members only, or (below the top level) as the net above. Arrow keys move and choose, as in any
// radio group.
function AccessChoice({ node, ctx }: { node: NetNode; ctx: TreeCtx }) {
  const { t } = useTranslation(NS);
  const { id, access } = node.channel;
  const key = `acc:${id}`;
  const choices = node.depth ? CHOICES : CHOICES.slice(0, 2);
  const current = choices.some(([value]) => value === access) ? access : "open";
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const choose = (next: Access) => {
    ctx.setMode("view");
    if (next !== current) {
      void ctx.run(key, () => api.editChannel(id, { access: next }));
    }
  };
  return (
    <div
      role="radiogroup"
      aria-label={t("admin.accessLabel")}
      className={ui.SEG}
      onKeyDown={(event) => {
        const step = {
          ArrowRight: 1,
          ArrowDown: 1,
          ArrowLeft: -1,
          ArrowUp: -1,
        }[event.key];
        if (step === undefined) return;
        event.preventDefault();
        const at = choices.findIndex(([value]) => value === current);
        const next = (at + step + choices.length) % choices.length;
        buttons.current[next]?.focus();
        choose(choices[next][0]);
      }}
    >
      {choices.map(([value, label], index) => (
        <button
          key={value}
          ref={(button) => {
            buttons.current[index] = button;
          }}
          type="button"
          role="radio"
          aria-checked={value === current}
          aria-disabled={ctx.pending.has(key) || undefined}
          tabIndex={value === current ? 0 : -1}
          className={ui.cx(
            ui.SEG_OPT,
            value === current ? ui.TAB_ON : ui.TAB_OFF,
          )}
          onClick={() => choose(value)}
        >
          {t(label)}
        </button>
      ))}
    </div>
  );
}

// The open net's name and description; Enter in the name saves, Esc cancels
function EditForm({
  node,
  ctx,
  onDone,
}: {
  node: NetNode;
  ctx: TreeCtx;
  onDone: () => void;
}) {
  const { t } = useTranslation(NS);
  const { channel } = node;
  const [name, setName] = useState(channel.name);
  const [description, setDescription] = useState(channel.description);
  const key = `edit:${channel.id}`;
  const renamed = name.trim() !== channel.name;
  const ready =
    name.trim() !== "" && (renamed || description !== channel.description);
  const save = () => {
    if (!ready) return;
    const edit: ChannelEdit = {};
    if (renamed) edit.name = name.trim();
    if (description !== channel.description) edit.description = description;
    void ctx.run(key, () => api.editChannel(channel.id, edit), onDone);
  };
  return (
    <form
      className={ui.EDIT}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onDone();
        }
      }}
    >
      <label className={ui.FIELD}>
        <span className={ui.FIELD_LABEL}>{t("admin.netName")}</span>
        <input
          autoFocus
          type="text"
          maxLength={100}
          className={ui.INPUT_SM}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className={ui.FIELD}>
        <span className={ui.FIELD_LABEL}>{t("admin.description")}</span>
        <textarea
          maxLength={1000}
          className={ui.TEXTAREA}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      {renamed && node.subtreeOnline && (
        <p className={ui.MUTED_XS}>{t("admin.renameMovesOut")}</p>
      )}
      <div className={ui.FORM_BTNS}>
        <button
          type="button"
          className={ui.cx(ui.BTN_SM, ui.SM_GHOST, ui.CONFIRM_CANCEL)}
          onClick={onDone}
        >
          {t("admin.cancel")}
        </button>
        {ready ? (
          <button type="submit" className={ui.cx(ui.BTN_SM, ui.SM_PRIMARY)}>
            {ctx.pending.has(key) && <Loader className={ui.LOADER} />}
            {t("admin.save")}
          </button>
        ) : (
          <button type="button" className={ui.SM_INERT} aria-disabled="true">
            {t("admin.save")}
          </button>
        )}
      </div>
    </form>
  );
}

// The same details in two frames: a sticky panel beside the list on a wide workspace, or the net's own
// screen with a sticky back bar on a narrow one. The title takes focus once, right after the net was opened.
function Frame({
  ctx,
  netKey,
  path,
  name,
  testId,
  action,
  children,
}: {
  ctx: TreeCtx;
  netKey: string;
  path: string;
  name: string;
  testId: string;
  // A button beside the title, such as editing the net
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation(NS);
  const titleId = useId();
  const section = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!title.current || !ctx.takeTitleFocus(netKey)) return;
    if (!ctx.wide) section.current?.scrollIntoView({ block: "start" });
    title.current.focus({ preventScroll: true });
  });

  const heading = (
    <h2
      ref={title}
      id={titleId}
      tabIndex={-1}
      className={ctx.wide ? ui.DETAIL_TITLE : ui.VIEW_TITLE}
    >
      {path && <span className={ui.TITLE_PATH}>{path}</span>}
      <span className={ctx.wide ? ui.TITLE_NAME : ui.VIEW_NAME}>{name}</span>
    </h2>
  );
  const close = () => ctx.closeNet();

  if (ctx.wide) {
    return (
      <section
        ref={section}
        id={ctx.detailsId}
        aria-labelledby={titleId}
        data-testid={testId}
        className={ui.SIDE}
        style={ui.SIDE_STYLE}
      >
        <div className={ui.DETAIL_HEAD}>
          {heading}
          {action}
          <button
            type="button"
            className={ui.ICON_BTN_GHOST}
            data-testid="close-net"
            aria-label={t("admin.closeNet", { name, ...RAW })}
            title={t("admin.closeNet", { name, ...RAW })}
            onClick={close}
          >
            <X className={ui.ICON} />
          </button>
        </div>
        {children}
      </section>
    );
  }
  return (
    <section
      ref={section}
      id={ctx.detailsId}
      aria-labelledby={titleId}
      data-testid={testId}
      className={ui.VIEW}
    >
      <div className={ui.VIEW_BAR}>
        <button
          type="button"
          className={ui.BACK_BTN}
          data-testid="back"
          aria-label={t("admin.back")}
          title={t("admin.back")}
          onClick={close}
        >
          <ArrowLeft className={ui.ICON} />
        </button>
        {heading}
        {action}
      </div>
      <div className={ui.VIEW_INNER}>{children}</div>
    </section>
  );
}

// Where focus goes once a picker, form or confirmation gives way to the plain details again
type Return = "member" | "subnet" | "remove" | "edit" | { chip: string };

export function NetDetails({
  node,
  ctx,
  mode,
  notice,
}: {
  node: NetNode;
  ctx: TreeCtx;
  mode: Mode;
  notice: ReactNode;
}) {
  const { t } = useTranslation(NS);
  const { channel } = node;
  const id = channel.id;
  const { byId } = ctx.derived;
  const members = [...channel.members].sort((a, b) => a.localeCompare(b));
  const revoked = new Set(
    ctx.users.filter((u) => u.revoked).map((u) => u.callsign),
  );
  const last = typeof mode === "object" ? mode.last : null;
  const memberKey = (callsign: string) => `mem:${id}:${callsign}`;
  const subnetsId = useId();
  // Names added since the sub-net form opened, in the order they succeeded
  const [added, setAdded] = useState<string[]>([]);
  const chips = useRef<HTMLDivElement>(null);
  const addMember = useRef<HTMLButtonElement>(null);
  const addSubnet = useRef<HTMLButtonElement>(null);
  const removeNet = useRef<HTMLButtonElement>(null);
  const editNet = useRef<HTMLButtonElement>(null);
  // After a chip's x removes it, focus moves to the next chip's x, or to '+ Jäsen'
  const refocus = useRef<{ callsign: string; index: number } | null>(null);
  const returnTo = useRef<Return | null>(null);

  useEffect(() => {
    const want = refocus.current;
    if (want && !channel.members.includes(want.callsign)) {
      refocus.current = null;
      const buttons = chips.current?.querySelectorAll("button");
      if (buttons?.length) {
        buttons[Math.min(want.index, buttons.length - 1)].focus();
      }
    }
    const back = returnTo.current;
    if (!back) return;
    const target =
      back === "member"
        ? addMember.current
        : back === "subnet"
          ? addSubnet.current
          : back === "remove"
            ? removeNet.current
            : back === "edit"
              ? editNet.current
              : ([
                  ...(chips.current?.querySelectorAll<HTMLElement>(
                    "[data-callsign]",
                  ) ?? []),
                ].find((b) => b.dataset.callsign === back.chip) ??
                addMember.current);
    if (target) {
      returnTo.current = null;
      target.focus();
    }
  });

  const backTo = (where: Return) => {
    returnTo.current = where;
    ctx.setMode("view");
  };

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

  const above = ancestors(id, byId).map((a) => byId.get(a)?.channel.name);
  const path = above.length ? `${above.join(" › ")} ›` : "";
  const hasDesc = channel.description !== "";

  return (
    <Frame
      ctx={ctx}
      netKey={`u:${id}`}
      path={path}
      name={channel.name}
      testId="net-panel"
      action={
        <button
          ref={editNet}
          type="button"
          className={ui.ICON_BTN_GHOST}
          data-testid="edit-net"
          aria-label={t("admin.editNet")}
          title={t("admin.editNet")}
          aria-pressed={mode === "edit"}
          onClick={() =>
            mode === "edit" ? backTo("edit") : ctx.setMode("edit")
          }
        >
          <Pencil className={ui.ICON} />
        </button>
      }
    >
      {notice}
      {mode === "edit" ? (
        <EditForm node={node} ctx={ctx} onDone={() => backTo("edit")} />
      ) : (
        hasDesc && <p className={ui.PANEL_DESC}>{channel.description}</p>
      )}
      {/* On the phone screen the bar's own border already separates a net without a description */}
      <div
        className={ui.cx(
          ui.DETAIL_BODY,
          (ctx.wide || hasDesc || mode === "edit") && ui.DETAIL_SPLIT,
        )}
      >
        <AccessChoice node={node} ctx={ctx} />
        {/* The sentence only where the choice alone does not say it all: whose members, or which net */}
        {(channel.access === "inherit" || node.rule.kind === "membersPlus") && (
          <AccessLine rule={node.rule} />
        )}
        {channel.access !== "invite" ? (
          members.length > 0 && (
            <p className={ui.MUTED_XS}>
              {t("admin.membersKept", { count: members.length })}
            </p>
          )
        ) : last !== null ? (
          <InlineConfirm
            text={
              node.rule.kind === "membersPlus"
                ? t("admin.lastMemberOnly", {
                    callsign: last,
                    count: node.rule.nets.length,
                    nets: node.rule.nets.join(", "),
                    ...RAW,
                  })
                : t("admin.lastMemberNobody", { callsign: last, ...RAW })
            }
            busy={ctx.pending.has(memberKey(last))}
            onCancel={() => backTo({ chip: last })}
            onConfirm={() =>
              void ctx.run(
                memberKey(last),
                () => api.removeMember(id, last),
                () => backTo("member"),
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
                    data-callsign={callsign}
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
                ref={addMember}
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
        {mode === "picker" && channel.access === "invite" && (
          <MemberPicker
            node={node}
            ctx={ctx}
            onClose={() => backTo("member")}
          />
        )}
        <InNet callsigns={node.online} />
        {node.children.length > 0 && (
          <div role="group" aria-labelledby={subnetsId} className={ui.SUBNETS}>
            <span id={subnetsId}>{t("admin.subnets")}</span>
            {node.children.map((child) => (
              <button
                key={child.channel.id}
                type="button"
                className={ui.SUBNET_LINK}
                data-testid="subnet-link"
                onClick={() => ctx.openNet(`u:${child.channel.id}`)}
              >
                {child.channel.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {mode === "view" && (
        <div className={ui.DETAIL_FOOT}>
          <button
            ref={addSubnet}
            type="button"
            className={ui.cx(ui.LINK_BTN, ui.LINK_MUTED)}
            onClick={() => {
              setAdded([]);
              ctx.setMode("subnet");
            }}
          >
            <Plus className={ui.ICON_META} />
            {t("admin.addSubnet")}
          </button>
          <button
            ref={removeNet}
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
        <div className={ui.DETAIL_FOOT_BLOCK}>
          <NameForm
            placeholder={t("admin.subnetName")}
            busy={adding(ctx.pending, id)}
            onCancel={() => backTo("subnet")}
            onSubmit={(name) =>
              ctx.run(
                `add:${id}:${name}`,
                () => api.addChannel(name, id),
                () => {
                  ctx.setExpanded(id, true);
                  setAdded((names) => [...names, name]);
                },
              )
            }
          />
          {added.length > 0 && (
            <p role="status" className={ui.MUTED_XS}>
              {t("admin.added", { names: added.join(", "), ...RAW })}
            </p>
          )}
        </div>
      )}
      {mode === "remove" && (
        <div className={ui.DETAIL_FOOT_BLOCK}>
          <InlineConfirm
            text={removeText}
            busy={ctx.pending.has(`rm:${id}`)}
            onCancel={() => backTo("remove")}
            onConfirm={() =>
              void ctx.run(
                `rm:${id}`,
                () => api.removeChannel(id),
                () => {
                  const next = focusAfterRemove(node, ctx.derived.roots);
                  ctx.closeNet(next === null ? null : `u:${next}`);
                },
              )
            }
          />
        </div>
      )}
    </Frame>
  );
}

// Read-only: subscribers are managed in ATAK Data Sync
export function MissionDetails({
  node,
  ctx,
  notice,
}: {
  node: MissionNode;
  ctx: TreeCtx;
  notice: ReactNode;
}) {
  const { t } = useTranslation(NS);
  const { name } = node.mission;
  return (
    <Frame
      ctx={ctx}
      netKey={`m:${name}`}
      path={t("admin.missions")}
      name={name}
      testId="mission-panel"
    >
      {notice}
      <div className={ui.cx(ui.DETAIL_BODY, ctx.wide && ui.DETAIL_SPLIT)}>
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
    </Frame>
  );
}
