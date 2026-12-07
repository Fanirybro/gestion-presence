import { hasPermission } from "../types";
import { flushSync } from "react-dom";
import {
  BadgeFormatMenu,
  type BadgePrintFormat,
} from "../components/BadgePrintFormat";
import { badgesApi, type BadgeData } from "../services/badges";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useApp } from "../app/context";
import { Back, Empty, Heading } from "../components/ui";
import { fullName } from "../utils";
import { generateQrCodeUrl } from "../utils/qrcode";

export default function AgentBadges() {
  const { db, user, notify } = useApp();
  const [printFormat, setPrintFormat] = useState<BadgePrintFormat>("cr80");
  const [badges, setBadges] = useState<BadgeData[] | null>(null);
  const [preparing, setPreparing] = useState(true);
  const preparationStarted = useRef(false);
  const [prepareError, setPrepareError] = useState("");
  const prepare = async () => {
    if (preparationStarted.current) return;
    preparationStarted.current = true;
    setPreparing(true);
    setPrepareError("");
    try {
      setBadges((await badgesApi.prepare()).badges);
    } catch (error) {
      preparationStarted.current = false;
      setPrepareError((error as Error).message);
    } finally {
      setPreparing(false);
    }
  };
  useEffect(() => { void prepare(); }, []);
  const [printing, setPrinting] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const agents = db.agents
    .filter(
      (a) =>
        a.isActive &&
        !a.deletedAt &&
        (!badges || badges.some((b) => b.personnel_id === a.id && b.token)),
    )
    .sort((a, b) => fullName(a).localeCompare(fullName(b)));
  const {
    data: images,
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["badge-sheet", badges],
    enabled: Boolean(badges) && agents.length > 0,
    queryFn: async () => {
      return Promise.all(
        agents.map((agent) =>
          generateQrCodeUrl(
            badges!.find((b) => b.personnel_id === agent.id)!.token!,
            {
              width: 320,
              margin: 2,
              errorCorrectionLevel: "M",
            },
          ),
        ),
      );
    },
  });
  const loadingBadges = preparing || (Boolean(badges) && agents.length > 0 && isPending);
  const ready =
    Boolean(badges) &&
    agents.length > 0 &&
    Boolean(images) &&
    !isError &&
    !preparing;
  const print = async () => {
    if (!ready || printing) return;
    setPrinting(true);
    try {
      await Promise.all(
        Array.from(sheet.current?.querySelectorAll("img") || []).map((img) =>
          img.decode(),
        ),
      );
      await document.fonts.ready;
      window.print();
    } catch {
      notify(
        "Les badges n’ont pas pu être préparés pour l’impression. Réessayez.",
        true,
      );
    } finally {
      setPrinting(false);
    }
  };
  return (
    <>
      {hasPermission(user, "agents") && <Back to="/agents" label="Personnel" />}
      <Heading
        title="Imprimer les badges"
        subtitle="Planche de badges à imprimer ou enregistrer en PDF"
      >
        <BadgeFormatMenu
          label={
            printing ? "Préparation…" : `Imprimer les ${agents.length} badges`
          }
          icon={<Printer size={18} />}
          primary
          disabled={!ready || printing}
          onSelect={(format) => {
            flushSync(() => setPrintFormat(format));
            void print();
          }}
        />
      </Heading>
      <p className="badge-download-note">Les badges existants sont conservés. Les badges manquants des personnels actifs sont créés automatiquement.</p>
      {loadingBadges && <p className="badge-preparation-label" role="status">{preparing ? "Préparation des badges…" : "Génération des QR codes…"}</p>}
      {prepareError && (
        <p className="form-error" role="alert">
          {prepareError}
        </p>
      )}
      {!agents.length ? (
        <Empty text="Aucun badge à imprimer" />
      ) : loadingBadges ? (
        <div className="badge-print-grid badge-skeleton-grid" aria-label="Préparation des badges">
          {agents.map((agent) => (
            <section className="badge-skeleton" key={agent.id} aria-hidden="true">
              <div className="badge-skeleton-header" />
              <div className="badge-skeleton-content">
                <div className="badge-skeleton-qr" />
                <div className="badge-skeleton-lines"><span /><span /><span /></div>
              </div>
            </section>
          ))}
        </div>
      ) : !badges ? (
        <div role="alert"><p>Impossible de récupérer les badges.</p><button className="button" onClick={() => void prepare()}>Réessayer</button></div>
      ) : isError ? (
        <div role="alert">
          <p>La génération des badges a échoué.</p>
          <button className="button" onClick={() => void refetch()}>
            Réessayer
          </button>
        </div>
      ) : isPending ? (
        <p role="status">Génération des badges…</p>
      ) : (
        <div
          ref={sheet}
          className="badge-print-grid"
          data-badge-format={printFormat}
          aria-label="Planche de badges"
        >
          {agents.map((agent, index) => (
            printFormat === "a6" ? (
              <section className="qr-badge-a6" key={agent.id}>
                <header className="qr-badge-header-a6">
                  <strong className="brand-title">presence+</strong>
                  <small>{db.settings.organization}</small>
                </header>
                <div className="badge-content-a6">
                  <div className="badge-qr-wrapper-a6">
                    <img
                      src={images![index]}
                      width={240}
                      height={240}
                      alt={`QR de pointage de ${fullName(agent)}`}
                    />
                  </div>
                  <div className="badge-info-a6">
                    <h2>{fullName(agent)}</h2>
                    <p>{agent.position}</p>
                    <span className="dept-tag-a6">
                      {db.departments.find((d) => d.id === agent.departmentId)?.name}
                    </span>
                    {!agent.isActive && (
                      <strong className="badge-inactive-a6">Agent inactif · Pointage désactivé</strong>
                    )}
                  </div>
                </div>
              </section>
            ) : (
              <section className="qr-badge" key={agent.id}>
                <div className="qr-badge-header">
                  presence+<small>{db.settings.organization}</small>
                </div>
                <div className="badge-content">
                  <div className="badge-qr-wrapper">
                    <img
                      src={images![index]}
                      width={240}
                      height={240}
                      alt={`QR de pointage de ${fullName(agent)}`}
                    />
                  </div>
                  <h2>{fullName(agent)}</h2>
                  <p>{agent.position}</p>
                  <span>{db.departments.find((d) => d.id === agent.departmentId)?.name}</span>
                  {!agent.isActive && (
                    <strong className="badge-inactive">Agent inactif · Pointage désactivé</strong>
                  )}
                </div>
              </section>
            )
          ))}
        </div>
      )}
    </>
  );
}
