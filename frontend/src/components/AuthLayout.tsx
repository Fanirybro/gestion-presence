import type { ReactNode } from "react";
import { QrCode, ScanLine, Check } from "lucide-react";
import "../pages/auth.css";
export default function AuthLayout({
  children,
  onboarding = false,
}: {
  children: ReactNode;
  onboarding?: boolean;
}) {
  return (
    <main className="auth-shell">
      <aside className="auth-story">
        <a href="/login" className="auth-logo" aria-label="presence+, accueil">
          <QrCode size={28} />
          <span>presence+</span>
        </a>
        <div className="auth-story-main">
          <p className="auth-kicker">GESTION DES PRÉSENCES</p>
          <h1>
            Des pointages
            <br />
            au suivi des
            <br />
            <em>présences.</em>
          </h1>
          <p className="auth-story-copy">
            Enregistrez les arrivées et les départs,
            <br />
            suivez les retards et gérez les absences.
          </p>
          <div className="auth-pass" aria-hidden="true">
            <div className="auth-pass-top">
              <span>EXEMPLE DE BADGE</span>
              <ScanLine size={23} />
            </div>
            <div className="auth-pass-middle">
              <span className="auth-pass-avatar">
                <QrCode size={45} />
              </span>
              <div>
                <strong>
                  Badge du
                  <br />
                  personnel
                </strong>
                <span>Pointage par code QR</span>
              </div>
            </div>
            <div className="auth-pass-bottom">
              <span>
                <Check size={14} />{" "}
                {onboarding
                  ? "Votre compte est prêt"
                  : "Arrivées et départs"}
              </span>
              <span>●</span>
            </div>
          </div>
        </div>
        <p className="auth-story-footer">Pointage par badge QR ou reconnaissance faciale</p>
      </aside>
      <section className="auth-panel">
        <div className="auth-panel-inner">{children}</div>
        <footer className="auth-footer">
          presence+ · Gestion des présences du personnel
        </footer>
      </section>
    </main>
  );
}
