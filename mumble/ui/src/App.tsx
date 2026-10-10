import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Admin } from "./Admin";
import { addTranslations, NS } from "./i18n";

// What mumblermapi's /api/v2/clients/data returns for the signed-in user, by way of rmapi
export interface ClientData {
  admin?: boolean;
  voice?: boolean;
  nets?: string[];
}

interface Props {
  data?: ClientData;
}

// Styling comes from rmui's Tailwind build, so use only classes rmui itself uses.
function Voice({ data }: { data: ClientData }) {
  const { t } = useTranslation(NS);
  const nets = data.nets ?? [];
  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      {data.voice === false && (
        <p className="rounded-md border p-3 text-destructive">
          {t("voiceOff")}
        </p>
      )}
      <p className="text-muted-foreground">{t("intro")}</p>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">{t("yourNets")}</h2>
        {nets.length ? (
          <ul className="space-y-2">
            {nets.map((net) => (
              <li key={net} className="rounded-md border bg-card p-2">
                {net.split("/").filter(Boolean).join(" › ")}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noNets")}</p>
        )}
      </section>
      {data.admin && <Admin />}
    </div>
  );
}

export default function MumbleApp({ data = {} }: Props) {
  const { i18n } = useTranslation();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void addTranslations(i18n).then(() => setReady(true));
  }, [i18n]);

  return ready ? <Voice data={data} /> : null;
}
