import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import { NS, RAW } from "../i18n";
import { X } from "../icons";
import { afterSent, suggest, type NetNode } from "../paths";
import * as ui from "../ui";
import type { TreeCtx } from "./types";

// Type-to-filter suggestions instead of a 150-option select. A pick adds at once and keeps focus for the next.
export function MemberPicker({
  node,
  ctx,
  onClose,
}: {
  node: NetNode;
  ctx: TreeCtx;
  onClose: () => void;
}) {
  const { t } = useTranslation(NS);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = node.channel.id;
  const hits = suggest(ctx.users, node.channel.members, text);
  const keyOf = (callsign: string) => `mem:${id}:${callsign}`;

  const add = (callsign: string) => {
    if (ctx.pending.has(keyOf(callsign))) return;
    const sent = text;
    void ctx.run(
      keyOf(callsign),
      () => api.addMember(id, callsign),
      () => {
        setText((current) => afterSent(current, sent));
        input.current?.focus();
      },
    );
  };
  const typed = text.trim() !== "";
  // Read out what Enter would add, since only an outline marks it on screen
  const status = !typed
    ? ""
    : hits.length
      ? t("admin.enterAdds", { callsign: hits[0].callsign, ...RAW })
      : t("admin.noCallsign");

  return (
    <div className={ui.PICKER}>
      <div className={ui.PICKER_ROW}>
        <input
          ref={input}
          autoFocus
          type="text"
          className={ui.INPUT_SM}
          value={text}
          placeholder={t("admin.callsign")}
          aria-label={t("admin.callsign")}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && hits.length) {
              event.preventDefault();
              add(hits[0].callsign);
            } else if (event.key === "Escape") {
              event.stopPropagation();
              onClose();
            }
          }}
        />
        <button
          type="button"
          className={ui.ICON_BTN_GHOST}
          aria-label={t("admin.close")}
          onClick={onClose}
        >
          <X className={ui.ICON} />
        </button>
      </div>
      <p className={ui.SR} aria-live="polite">
        {status}
      </p>
      {typed &&
        (hits.length ? (
          <div className={ui.CHIPS_ROW} data-testid="suggestions">
            {hits.map((user, index) => (
              <button
                key={user.callsign}
                type="button"
                className={ui.cx(
                  ui.CHIP_PICK,
                  index === 0 ? ui.CHIP_PICK_FIRST : ui.CHIP_PICK_REST,
                )}
                disabled={ctx.pending.has(keyOf(user.callsign))}
                onClick={() => add(user.callsign)}
              >
                {user.online?.length ? (
                  <>
                    <span className={ui.DOT_ON} />
                    <span className={ui.SR}>{t("admin.isOnline")}</span>
                  </>
                ) : null}
                {user.callsign}
              </button>
            ))}
          </div>
        ) : (
          <p className={ui.MUTED_XS}>{t("admin.noCallsign")}</p>
        ))}
      {node.rule.kind === "open" && (
        <p className={ui.MUTED_XS}>{t("admin.firstMember")}</p>
      )}
    </div>
  );
}
