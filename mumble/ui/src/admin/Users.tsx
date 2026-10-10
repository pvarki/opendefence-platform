import { useTranslation } from "react-i18next";

import { api, type User } from "../api";
import { NS, RAW } from "../i18n";
import { listUsers, pathLabel } from "../paths";
import * as ui from "../ui";
import type { Run } from "./types";

// The state shown always comes from the server after the reload: no optimistic flip
function VoiceSwitch({
  user,
  run,
  busy,
}: {
  user: User;
  run: Run;
  busy: boolean;
}) {
  const { t } = useTranslation(NS);
  const on = !user.voice_disabled;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={t("admin.voiceFor", { callsign: user.callsign, ...RAW })}
      className={ui.SWITCH_BTN}
      disabled={busy}
      onClick={() =>
        void run(`voice:${user.callsign}`, () =>
          api.setVoice(user.callsign, !on),
        )
      }
    >
      <span
        className={ui.cx(
          ui.SWITCH_TRACK,
          on ? ui.SWITCH_TRACK_ON : ui.SWITCH_TRACK_OFF,
        )}
      >
        <span
          data-state={on ? "checked" : "unchecked"}
          className={ui.cx(
            ui.SWITCH_THUMB,
            on ? ui.SWITCH_THUMB_ON : ui.SWITCH_THUMB_OFF,
          )}
        />
      </span>
    </button>
  );
}

function presenceDot(user: User) {
  if (user.online === null) return ui.DOT_UNKNOWN;
  return user.online.length ? ui.DOT_ON : ui.DOT_OFF;
}

export function UsersList({
  users,
  query,
  run,
  pending,
}: {
  users: User[];
  query: string;
  run: Run;
  pending: Set<string>;
}) {
  const { t } = useTranslation(NS);
  const shown = listUsers(users, query);
  if (!shown.length) {
    return (
      <p className={ui.NOMATCH}>
        {t("admin.noMatches", { q: query.trim(), ...RAW })}
      </p>
    );
  }
  return (
    <ul className={ui.USER_LIST}>
      {shown.map((user) => (
        <li
          key={user.callsign}
          className={ui.USER_ROW}
          data-testid={`user-${user.callsign}`}
        >
          <span className={presenceDot(user)} />
          <span className={ui.USER_CALLSIGN}>{user.callsign}</span>
          {user.voice_disabled ? (
            <span className={ui.USER_WHERE_OFF}>{t("admin.voiceOff")}</span>
          ) : (
            <span className={ui.USER_WHERE}>
              {user.online?.map(pathLabel).join(", ")}
            </span>
          )}
          <VoiceSwitch
            user={user}
            run={run}
            busy={pending.has(`voice:${user.callsign}`)}
          />
        </li>
      ))}
    </ul>
  );
}
