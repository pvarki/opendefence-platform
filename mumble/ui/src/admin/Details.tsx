import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import { NS, RAW } from "../i18n";
import { ArrowLeft, CornerLeftUp, Flag, Lock, Plus, Trash, X } from "../icons";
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

// The same details in two frames: a sticky panel beside the list on a wide workspace, or the net's own
// screen with a sticky back bar on a narrow one. The title takes focus once, right after the net was opened.
function Frame({
  ctx,
  netKey,
  path,
  name,
  testId,
  children,
}: {
  ctx: TreeCtx;
  netKey: string;
  path: string;
  name: string;
  testId: string;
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
      </div>
      <div className={ui.VIEW_INNER}>{children}</div>
    </section>
  );
}

// Where focus goes once a picker, form or confirmation gives way to the plain details again
type Return = "member" | "subnet" | "remove" | { chip: string };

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
    >
      {notice}
      {hasDesc && <p className={ui.PANEL_DESC}>{channel.description}</p>}
      {/* On the phone screen the bar's own border already separates a net without a description */}
      <div
        className={ui.cx(
          ui.DETAIL_BODY,
          (ctx.wide || hasDesc) && ui.DETAIL_SPLIT,
        )}
      >
        <AccessLine rule={node.rule} />
        {last !== null ? (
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
        {mode === "picker" && (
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
