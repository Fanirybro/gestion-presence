import { useState } from "react";
import { Modal } from "./ui";
import {
  isSuperAdmin,
  type User,
  type UserPermissions,
} from "../types";
import {
  ShieldAlert,
  Save,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ChevronDown,
  ChevronsUpDown,
  QrCode,
  CalendarCheck,
  Files,
  Users,
  Settings,
} from "lucide-react";

interface Props {
  targetUser: User;
  rolePermissions?: UserPermissions;
  close: () => void;
  onSave: (userId: string, permissions: UserPermissions) => Promise<void>;
}

interface PermItemConfig {
  key: keyof UserPermissions;
  title: string;
  description: string;
  isSubItem?: boolean;
}

interface PermGroupConfig {
  id: string;
  title: string;
  icon: typeof QrCode;
  items: PermItemConfig[];
}

const PERMISSION_GROUPS: PermGroupConfig[] = [
  {
    id: "dashboard",
    title: "Tableau de bord",
    icon: CalendarCheck,
    items: [{ key: "dashboard", title: "Tableau de bord", description: "Afficher les indicateurs du tableau de bord" }],
  },
  {
    id: "pointage",
    title: "Pointage & Bornes Kiosk",
    icon: QrCode,
    items: [
      {
        key: "scan",
        title: "Pointage QR Code",
        description: "Scanner les badges des agents pour enregistrer arrivées et départs",
      },
      {
        key: "kiosk",
        title: "Pointage Facial (Borne Kiosk)",
        description: "Accès à la borne de reconnaissance faciale en direct",
      },
    ],
  },
  {
    id: "presences",
    title: "Suivi des Présences",
    icon: CalendarCheck,
    items: [
      {
        key: "presences",
        title: "Module Présences",
        description: "Consulter la liste des présences, retards et absences",
      },
      {
        key: "presences_justify",
        title: "Justifier une absence",
        description: "Enregistrer un motif d'absence justifiée pour un agent",
        isSubItem: true,
      },
    ],
  },
  {
    id: "reports",
    title: "Rapports & Feuilles d'émargement",
    icon: Files,
    items: [
      {
        key: "reports",
        title: "Consultation des Rapports",
        description: "Visualiser les statistiques et synthèses périodiques",
      },
      {
        key: "reports_print",
        title: "Impression des Rapports & Fiches",
        description: "Imprimer la fiche de présence et les rapports en PDF",
        isSubItem: true,
      },
    ],
  },
  {
    id: "personnel",
    title: "Ressources Humaines & Personnel",
    icon: Users,
    items: [
      {
        key: "leaves",
        title: "Congés & Permissions",
        description: "Traiter et valider les demandes d'absences autorisées",
      },
      {
        key: "agents",
        title: "Répertoire du Personnel",
        description: "Consulter l'annuaire et les fiches des employés",
      },
      {
        key: "agents_manage",
        title: "Gestion des Employés",
        description: "Créer, modifier ou désactiver des profils d'agents",
        isSubItem: true,
      },
      {
        key: "agents_badges",
        title: "Badges & QR Codes",
        description: "Générer et réimprimer les badges et cartes de présence",
        isSubItem: true,
      },
    ],
  },
  {
    id: "admin",
    title: "Administration & Paramètres Système",
    icon: Settings,
    items: [
      {
        key: "departments",
        title: "Divisions",
        description: "Gérer l'organigramme et les divisions",
      },
      {
        key: "face_enroll",
        title: "Enrôlement Facial",
        description: "Enregistrer les photos et visages des employés",
      },
    ],
  },
];

export default function UserPermissionsModal({ targetUser, rolePermissions, close, onSave }: Props) {
  const isSuperadmin = isSuperAdmin(targetUser.role);

  const [perms, setPerms] = useState<UserPermissions>(() => {
    if (isSuperadmin) {
      const all: UserPermissions = {};
      PERMISSION_GROUPS.forEach((g) => {
        g.items.forEach((item) => {
          all[item.key] = true;
        });
      });
      return all;
    }
    return { ...targetUser.permissions };
  });

  // Accor…1611 tokens truncated…tiveCount} / {totalCount} actif{activeCount > 1 ? "s" : ""}
                    </span>
                    <ChevronDown size={17} className="perm-accordion-chevron" />
                  </div>
                </button>

                {isOpen && (
                  <div className="perm-accordion-content">
                    {group.items.map((item) => {
                      return (
                        <div
                          key={item.key}
                          className={`perm-item ${item.isSubItem ? "sub-item" : ""}`}
                        >
                          <div className="perm-item-details">
                            <span className="perm-item-title">{item.title}</span>
                            <span className="perm-item-desc">{item.description}</span>
                          </div>
                          {isSuperadmin ? <span>Actif</span> : (
                            <select
                              aria-label={item.title}
                              value={perms[item.key] === undefined ? "" : String(perms[item.key])}
                              disabled={saving}
                              onChange={(event) => setOverride(String(item.key), event.target.value)}
                            >
                              <option value="">Rôle ({rolePermissions?.[item.key] === true ? "actif" : "inactif"})</option>
                              <option value="true">Autoriser</option>
                              <option value="false">Refuser</option>
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {error && (
          <p className="form-error" role="alert" style={{ marginTop: "12px" }}>
            {error}
          </p>
        )}

        <footer style={{ marginTop: "20px", display: "flex", justifyContent: "flex-end", gap: "10px" }}>
          <button type="button" className="button" onClick={close} disabled={saving}>
            {isSuperadmin ? "Fermer" : "Annuler"}
          </button>
          {!isSuperadmin && (
            <button type="submit" className="button primary" disabled={saving}>
              <Save size={16} />
              <span>{saving ? "Enregistrement…" : "Enregistrer les autorisations"}</span>
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}
