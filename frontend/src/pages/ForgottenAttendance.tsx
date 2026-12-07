import { Link } from "react-router-dom";
import { CalendarPlus, ShieldCheck } from "lucide-react";
import { Heading } from "../components/ui";

export default function ForgottenAttendance() {
  return (
    <>
      <Heading
        title="Ajouter un pointage"
        subtitle="Faire régulariser un oubli de badge"
      />
      <section className="forgotten-attendance data-section">
        <ShieldCheck size={36} aria-hidden="true" />
        <h2>Régulariser un pointage oublié</h2>
        <p>
          Ouvrez le relevé de l’agent à la date concernée. Sélectionnez l’action de
          correction, renseignez l’heure d’arrivée ou de départ, puis indiquez le motif.
        </p>
        <Link className="button primary" to="/presences">
          <CalendarPlus size={20} aria-hidden="true" />
          Consulter le relevé concerné
        </Link>
      </section>
    </>
  );
}
