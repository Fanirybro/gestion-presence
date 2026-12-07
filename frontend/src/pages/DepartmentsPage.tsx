import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import {
  Layers,
  Plus,
  Search,
  Users,
  UserPlus,
  CheckCircle2,
  XCircle,
  Pencil,
  ArrowUpRight,
  Power,
  X,
  UserCheck,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { useApp } from "../app/context";
import { Heading, Empty, Modal, Confirm } from "../components/ui";
import { TableSkeleton } from "../components/Skeleton";
import { personnelApi, type DivisionResponsable } from "../services/personnel";
import { RowActionsMenu } from "../components/RowActionsMenu";
import { ModalAjouterPersonnelsDivision } from "./departments/ModalAjouterPersonnelsDivision";
import { hasPermission, isSuperAdmin } from "../types";

type DepartmentItem = {
  id: string;
  name: string;
  isActive?: boolean;
  responsables?: DivisionResponsable[];
};

export default function DepartmentsPage() {
  const navigate = useNavigate();
  const { db, user, refreshPersonnel, notify, personnelLoading } = useApp();

  const isCoordinator = isSuperAdmin(user?.role);
  const managedDivisions = Array.isArray(user?.managed_division_ids)
    ? user.managed_division_ids.map(String)
    : [];

  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [modalMode, setModalMode] = useState<"CREATE" | "RENAME" | null>(null);
  const [targetDept, setTargetDept] = useState<DepartmentItem | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [selectedResponsableIds, setSelectedResponsableIds] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirmToggle, setConfirmToggle] = useState<DepartmentItem | null>(null);
  const [addingPersonnelToDept, setAddingPersonnelToDept] = useState<DepartmentItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DepartmentItem | null>(null);
  const [deleteAgents, setDeleteAgents] = useState(false);
  const [deleteCountdown, setDeleteCountdown] = useState(5);
  const [unassignedPersonnel, setUnassignedPersonnel] = useState<Array<{ id: string; nom: string; prenom: string; actif: boolean }> | null>(null);
  const [assignmentDivisionId, setAssignmentDivisionId] = useState("");

  useEffect(() => {
    if (!confirmDelete) return;
    setDeleteCountdown(5);
    const timer = window.setInterval(() => {
      setDeleteCountdown((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [confirmDelete]);

  const { data: membersData } = useQuery({
    queryKey: ["personnel-members", user?.organisationId, user?.id],
    queryFn: personnelApi.members,
    enabled: isCoordinator,
  });
  const membres = membersData?.membres || [];

  const canManageDepartments = hasPermission(user, "departments");

  // Accessible departments based on user scope
  const allDepartments: DepartmentItem[] = isCoordinator
    ? db.departments
    : db.departments.filter((d) => managedDivisions.includes(String(d.id)));

  // Statistics
  const totalCount = allDepartments.length;
  const activeCount = allDepartments.filter((d) => d.isActive !== false).length;
  const inactiveCount = totalCount - activeCount;
  const totalAgentsCount = isCoordinator
    ? db.agents.filter((a) => Boolean(a.departmentId)).length
    : db.agents.filter((a) => Boolean(a.departmentId) && managedDivisions.includes(String(a.departmentId))).length;

  // Filtered departments list
  const filteredDepartments = allDepartments
    .filter((d) => {
      const matchesSearch =
        d.name.toLowerCase().includes(search.toLowerCase()) ||
        (d.responsables &&
          d.responsables.some((r) =>
            `${r.nom} ${r.prenom}`.toLowerCase().includes(search.toLowerCase()),
          ));
      const isActive = d.isActive !== false;
      const matchesStatus =
        filterStatus === "ALL"
          ? true
          : filterStatus === "ACTIVE"
            ? isActive
            : !isActive;
      return matchesSearch && matchesStatus;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Count agents for a given department
  const getDepartmentStats = (deptId: string) => {
    const agents = db.agents.filter((a) => a.departmentId === deptId);
    const active = agents.filter((a) => a.isActive).length;
    return { total: agents.length, active };
  };

  const handleOpenCreate = () => {
    setNameInput("");
    setSelectedResponsableIds([]);
    setError("");
    setModalMode("CREATE");
    setTargetDept(null);
  };

  const handleOpenRename = (dept: DepartmentItem) => {
    setNameInput(dept.name);
    setSelectedResponsableIds(dept.responsables?.map((r) => r.id) || []);
    setError("");
    setTargetDept(dept);
    setModalMode("RENAME");
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) {
      setError("Le nom de la division ne peut pas être vide.");
      return;
    }

    // Check duplicate
    const duplicate = db.departments.some(
      (d) =>
        d.name.toLowerCase() === trimmed.toLowerCase() &&
        (!targetDept || d.id !== targetDept.id),
    );
    if (duplicate) {
      setError("Une division portant ce nom existe déjà.");
      return;
    }

    setPending(true);
    setError("");
    try {
      if (modalMode === "CREATE") {
        await personnelApi.createDepartment({
          nom: trimmed,
          responsable_ids: selectedResponsableIds,
        });
        notify("Division créée avec succès.");
      } else if (modalMode === "RENAME" && targetDept) {
        await personnelApi.updateDepartment(targetDept.id, {
          nom: trimmed,
          ...(isCoordinator ? { responsable_ids: selectedResponsableIds } : {}),
        });
        notify("Division mise à jour avec succès.");
      }
      await refreshPersonnel();
      setModalMode(null);
      setNameInput("");
      setSelectedResponsableIds([]);
      setTargetDept(null);
    } catch (err) {
      setError((err as Error).message);
      notify((err as Error).message, true);
    } finally {
      setPending(false);
    }
  };

  const handleDeleteDivision = async () => {
    if (!confirmDelete || deleteCountdown > 0 || pending) return;
    setPending(true);
    try {
      const result = await personnelApi.deleteDivision(confirmDelete.id, deleteAgents);
      setConfirmDelete(null);
      setDeleteAgents(false);
      await refreshPersonnel();
      if (isCoordinator && !deleteAgents && result.unassignedPersonnel.length > 0) {
        setUnassignedPersonnel(result.unassignedPersonnel);
        setAssignmentDivisionId("");
      } else {
        notify(
          deleteAgents
            ? `Division supprimée et ${result.deletedAgentsCount} agent(s) supprimé(s).`
            : result.unassignedPersonnel.length > 0
              ? "Division supprimée. Le coordonnateur peut réaffecter les agents conservés."
              : "Division supprimée avec succès.",
        );
      }
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setPending(false);
    }
  };

  const handleAssignUnassigned = async () => {
    if (!assignmentDivisionId || !unassignedPersonnel?.length || pending) return;
    setPending(true);
    try {
      const result = await personnelApi.assignPersonnelToDivision(
        assignmentDivisionId,
        unassignedPersonnel.map((personnel) => personnel.id),
      );
      await refreshPersonnel();
      setUnassignedPersonnel(null);
      setAssignmentDivisionId("");
      notify(`${result.count} agent(s) affecté(s) à la division.`);
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setPending(false);
    }
  };

  const handleToggleStatus = async (dept: DepartmentItem) => {
    const isCurrentlyActive = dept.isActive !== false;
    const { active } = getDepartmentStats(dept.id);

    // Business rule: cannot deactivate if active agents exist
    if (isCurrentlyActive && active > 0) {
      notify(
        `Impossible de désactiver : cette division contient ${active} agent(s) actif(s). Réaffectez-les d'abord.`,
        true,
      );
      setConfirmToggle(null);
      return;
    }

    setPending(true);
    try {
      await personnelApi.updateDepartment(dept.id, {
        actif: !isCurrentlyActive,
      });
      await refreshPersonnel();
      notify(
        isCurrentlyActive
          ? "Division désactivée."
          : "Division réactivée avec succès.",
      );
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setPending(false);
      setConfirmToggle(null);
    }
  };

  return (
    <>
      <Heading
        title="Divisions"
        subtitle="Gestion des divisions et des responsables"
      >
        {isCoordinator && (
          <button className="button primary" onClick={handleOpenCreate}>
            <Plus size={16} />
            Nouvelle division
          </button>
        )}
      </Heading>

      {/* KPI Metrics Strip */}
      <div className="rp-metrics-row">
        <div className="rp-metric-cell">
          <span className="rp-metric-label">
            <CheckCircle2 size={14} style={{ color: "#1e6b52" }} /> Divisions actives
          </span>
          <strong className="rp-metric-value green">{activeCount}</strong>
          <small className="rp-metric-sub">Sur un total de {totalCount}</small>
        </div>

        <div className="rp-metric-cell">
          <span className="rp-metric-label">
            <XCircle size={14} /> Divisions inactives
          </span>
          <strong className="rp-metric-value">{inactiveCount}</strong>
          <small className="rp-metric-sub">Archivées ou suspendues</small>
        </div>

        <div className="rp-metric-cell">
          <span className="rp-metric-label">
            <Users size={14} /> Effectif rattaché
          </span>
          <strong className="rp-metric-value">{totalAgentsCount}</strong>
          <small className="rp-metric-sub">Agents dans votre périmètre</small>
        </div>

        <div className="rp-metric-cell">
          <span className="rp-metric-label">
            <Layers size={14} /> Moyenne par division
          </span>
          <strong className="rp-metric-value">
            {activeCount > 0 ? (totalAgentsCount / activeCount).toFixed(1) : "0"}
          </strong>
          <small className="rp-metric-sub">Agents par division active</small>
        </div>
      </div>

      {/* Clean Tabs & Filter Toolbar */}
      <div className="dept-toolbar-row">
        <div className="profile-clean-tabs" role="tablist" aria-label="Filtrer par statut">
          <button
            type="button"
            role="tab"
            aria-selected={filterStatus === "ALL"}
            className={`profile-tab-item ${filterStatus === "ALL" ? "active" : ""}`}
            onClick={() => setFilterStatus("ALL")}
          >
            <span>Toutes les divisions ({totalCount})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={filterStatus === "ACTIVE"}
            className={`profile-tab-item ${filterStatus === "ACTIVE" ? "active" : ""}`}
            onClick={() => setFilterStatus("ACTIVE")}
          >
            <CheckCircle2 size={14} />
            <span>Actifs ({activeCount})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={filterStatus === "INACTIVE"}
            className={`profile-tab-item ${filterStatus === "INACTIVE" ? "active" : ""}`}
            onClick={() => setFilterStatus("INACTIVE")}
          >
            <XCircle size={14} />
            <span>Inactifs ({inactiveCount})</span>
          </button>
        </div>

        <div
          className="unified-filter-bar"
          style={{
            marginBottom: 0,
            minHeight: 44,
            padding: "2px 10px 2px 14px",
            width: "100%",
            maxWidth: 360,
          }}
        >
          <div className="unified-filter-segment segment-search" style={{ flex: 1, height: 38 }}>
            <Search size={15} className="segment-icon" aria-hidden="true" />
            <div className="segment-input-group">
              <input
                aria-label="Rechercher une division ou responsable"
                placeholder="Rechercher division ou responsable…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="unified-search-input"
              />
            </div>
            {search && (
              <button
                type="button"
                className="segment-clear-btn"
                onClick={() => setSearch("")}
                title="Effacer la recherche"
                aria-label="Effacer la recherche"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Departments Table */}
      <section className="data-section">
        {personnelLoading ? (
          <div role="status" aria-label="Chargement des divisions" aria-busy="true">
            <TableSkeleton columns={6} rows={6} />
          </div>
        ) : !filteredDepartments.length ? (
          <Empty
            text={
              totalCount === 0
                ? "Aucune division enregistrée pour le moment."
                : "Aucune division ne correspond aux filtres de recherche."
            }
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>DIVISION</th>
                  <th>RESPONSABLE(S)</th>
                  <th>STATUT</th>
                  <th>EFFECTIF RATTACHÉ</th>
                  <th>AGENTS ACTIFS</th>
                  <th style={{ textAlign: "right" }}>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filteredDepartments.map((dept) => {
                  const isActive = dept.isActive !== false;
                  const stats = getDepartmentStats(dept.id);
                  const respList = dept.responsables || [];

                  return (
                    <tr key={dept.id}>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 8,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              background: isActive ? "#e8f5ed" : "#f1f3f2",
                              color: isActive ? "#1e6b52" : "#7d8b84",
                              flexShrink: 0,
                            }}
                          >
                            <Layers size={16} />
                          </span>
                          <div>
                            <strong style={{ fontSize: 13, color: isActive ? "#1a2720" : "#7d8b84" }}>
                              {dept.name}
                            </strong>
                            <small
                              style={{
                                display: "block",
                                color: "#8a968f",
                                fontSize: 10,
                                marginTop: 1,
                              }}
                            >
                              Identifiant : #{dept.id.slice(0, 8)}
                            </small>
                          </div>
                        </div>
                      </td>

                      <td>
                        {respList.length === 0 ? (
                          <span style={{ color: "#8a968f", fontSize: 12 }}>Aucun responsable</span>
                        ) : (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                            {respList.map((r) => (
                              <span
                                key={r.id}
                                className="badge"
                                style={{
                                  background: "#edf4f0",
                                  color: "#1e6b52",
                                  fontSize: 11,
                                  padding: "3px 8px",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                }}
                              >
                                <UserCheck size={12} />
                                {r.nom} {r.prenom}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td>
                        <span className={`badge ${isActive ? "present" : "absent"}`}>
                          <i />
                          {isActive ? "Actif" : "Inactif"}
                        </span>
                      </td>

                      <td>
                        <Link
                          to={`/agents?department=${dept.id}`}
                          className="text-link"
                          title="Voir les agents de cette division"
                          style={{ gap: 4 }}
                        >
                          <strong>{stats.total}</strong> agent{stats.total > 1 ? "s" : ""}
                          <ArrowUpRight size={13} />
                        </Link>
                      </td>

                      <td>
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: stats.active > 0 ? "#1e6b52" : "#8a968f",
                          }}
                        >
                          {stats.active} actif{stats.active > 1 ? "s" : ""}
                        </span>
                      </td>

                      <td style={{ textAlign: "right" }}>
                        <RowActionsMenu
                          ariaLabel={`Actions pour la division ${dept.name}`}
                          items={[
                            hasPermission(user, "agents") && {
                              label: "Voir les agents",
                              icon: <Users size={14} />,
                              onClick: () => navigate(`/agents?department=${dept.id}`),
                            },
                            {
                              label: "Ajouter des personnels",
                              icon: <UserPlus size={14} />,
                              disabled: !isActive || pending,
                              onClick: () => setAddingPersonnelToDept(dept),
                            },
                            {
                              label: isCoordinator ? "Modifier / Responsables" : "Renommer la division",
                              icon: <Pencil size={14} />,
                              disabled: pending,
                              onClick: () => handleOpenRename(dept),
                            },
                            ...(canManageDepartments
                              ? [
                                  {
                                    label: isActive ? "Désactiver la division" : "Réactiver la division",
                                    icon: <Power size={14} />,
                                    variant: (isActive ? "danger" : "default") as "danger" | "default",
                                    disabled: pending || (isActive && stats.active > 0),
                                    title:
                                      isActive && stats.active > 0
                                        ? "Cette division contient des agents actifs et ne peut pas être désactivée"
                                        : undefined,
                                    onClick: () => setConfirmToggle(dept),
                                  },
                                  {
                                    label: "Supprimer la division",
                                    icon: <Trash2 size={14} />,
                                    variant: "danger" as const,
                                    disabled: pending,
                                    onClick: () => {
                                      setDeleteAgents(false);
                                      setDeleteCountdown(5);
                                      setConfirmDelete(dept);
                                    },
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal Add / Edit */}
      <AnimatePresence>
        {modalMode && (
          <Modal
            key="dept-modal"
            title={modalMode === "CREATE" ? "Nouvelle division" : "Modifier la division"}
            close={() => {
              if (!pending) setModalMode(null);
            }}
          >
            <form onSubmit={handleSaveModal}>
              <div className="field">
                <label htmlFor="dept-name-input">
                  Nom de la division <span style={{ color: "#a4384c" }}>*</span>
                </label>
                <input
                  id="dept-name-input"
                  type="text"
                  required
                  maxLength={100}
                  autoFocus
                  placeholder="Ex : Direction Technique, Finances, Logistique…"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  disabled={pending}
                />
                <small>Nom clair et explicite pour identifier cette division.</small>
              </div>

              {isCoordinator && <div className="field">
                <label>Responsable(s) assigné(s)</label>
                <div
                  style={{
                    maxHeight: 180,
                    overflowY: "auto",
                    border: "1px solid #d0ded6",
                    borderRadius: 8,
                    padding: "6px 8px",
                    background: "#fcfdfc",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  {membres.length === 0 ? (
                    <small style={{ color: "#8a968f", padding: 6 }}>
                      Aucun membre disponible dans cette organisation.
                    </small>
                  ) : (
                    membres.map((m) => {
                      const checked = selectedResponsableIds.includes(String(m.id));
                      return (
                        <label
                          key={m.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "4px 6px",
                            cursor: "pointer",
                            fontSize: 13,
                            borderRadius: 4,
                            background: checked ? "#edf4f0" : "transparent",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={pending}
                            onChange={(e) => {
                              const sid = String(m.id);
                              if (e.target.checked) {
                                setSelectedResponsableIds([...selectedResponsableIds, sid]);
                              } else {
                                setSelectedResponsableIds(selectedResponsableIds.filter((id) => id !== sid));
                              }
                            }}
                          />
                          <span>
                            <strong>
                              {m.nom} {m.prenom}
                            </strong>{" "}
                            {!m.actif && <small style={{ color: "#a4384c" }}>(inactif)</small>}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
                <small>
                  Les responsables auront accès uniquement aux personnels, pointages et congés de cette division.
                </small>
              </div>}

              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}

              <footer>
                <button
                  type="button"
                  className="button"
                  disabled={pending}
                  onClick={() => setModalMode(null)}
                >
                  Annuler
                </button>
                <button type="submit" className="button primary" disabled={pending}>
                  {pending
                    ? "Enregistrement…"
                    : modalMode === "CREATE"
                      ? "Créer la division"
                      : "Enregistrer"}
                </button>
              </footer>
            </form>
          </Modal>
        )}
      </AnimatePresence>

      {/* Modal d'ajout / affectation de personnels à la division */}
      <AnimatePresence>
        {addingPersonnelToDept && (
          <ModalAjouterPersonnelsDivision
            division={{ id: addingPersonnelToDept.id, name: addingPersonnelToDept.name }}
            onClose={() => setAddingPersonnelToDept(null)}
            onSuccess={() => setAddingPersonnelToDept(null)}
          />
        )}
      </AnimatePresence>

      {/* Confirmation de suppression d'une division */}
      <AnimatePresence>
        {confirmDelete && (
          <Modal
            key="confirm-delete-division"
            title={`Supprimer la division « ${confirmDelete.name} » ?`}
            close={() => {
              if (!pending) {
                setConfirmDelete(null);
                setDeleteAgents(false);
              }
            }}
          >
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16 }}>
              <AlertTriangle size={20} color="#b45309" style={{ flexShrink: 0, marginTop: 2 }} />
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
                {hasPermission(user, "agents_manage")
                  ? "Cette action est irréversible. Vous pouvez conserver les agents sans division ou les supprimer avec leurs données de présence."
                  : "Cette action est irréversible. Les agents de cette division seront conservés sans affectation."}
              </p>
            </div>

            {hasPermission(user, "agents_manage") && <label style={{ display: "flex", alignItems: "flex-start", gap: 9, padding: 12, border: "1px solid #d9e2dc", borderRadius: 9, marginBottom: 18, cursor: pending ? "not-allowed" : "pointer" }}>
              <input
                type="checkbox"
                checked={deleteAgents}
                disabled={pending}
                onChange={(event) => setDeleteAgents(event.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong style={{ display: "block", fontSize: 13 }}>Supprimer également les agents rattachés</strong>
                <small style={{ display: "block", color: "#75827a", lineHeight: 1.45, marginTop: 3 }}>
                  Les agents et leurs pointages, présences, badges, absences autorisées et profils faciaux seront supprimés.
                </small>
              </span>
            </label>}

            {deleteAgents && (
              <p role="alert" style={{ color: "#a4384c", fontSize: 12, margin: "-6px 0 14px" }}>
                Attention : les données associées à ces agents seront également supprimées.
              </p>
            )}

            <footer>
              <button
                type="button"
                className="button"
                disabled={pending}
                onClick={() => {
                  setConfirmDelete(null);
                  setDeleteAgents(false);
                }}
              >
                Annuler
              </button>
              <button
                type="button"
                className="button primary"
                style={{ background: "#a4384c", borderColor: "#a4384c" }}
                disabled={pending || deleteCountdown > 0}
                onClick={() => void handleDeleteDivision()}
              >
                <Trash2 size={15} />
                {pending ? "Suppression…" : `Confirmer la suppression${deleteCountdown > 0 ? ` (${deleteCountdown}s)` : ""}`}
              </button>
            </footer>
          </Modal>
        )}
      </AnimatePresence>

      {/* Liste des agents devenus non affectés */}
      <AnimatePresence>
        {unassignedPersonnel && (
          <Modal
            key="unassigned-personnel"
            title="Agents non affectés"
            close={() => {
              if (!pending) setUnassignedPersonnel(null);
            }}
          >
            <p style={{ fontSize: 13, color: "#64736a", marginTop: 0 }}>
              La division a été supprimée. Les agents suivants ne sont désormais rattachés à aucune division.
            </p>
            <div
              style={{
                maxHeight: 240,
                overflowY: "auto",
                border: "1px solid #d9e2dc",
                borderRadius: 8,
                padding: 8,
                marginBottom: 16,
              }}
            >
              {unassignedPersonnel.map((personnel) => (
                <div key={personnel.id} style={{ padding: "8px 6px", borderBottom: "1px solid #edf1ee", display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>{personnel.nom} {personnel.prenom}</span>
                  <small style={{ color: personnel.actif ? "#1e6b52" : "#8a968f" }}>
                    {personnel.actif ? "Actif" : "Inactif"}
                  </small>
                </div>
              ))}
            </div>
            {allDepartments.some((division) => division.isActive !== false) ? (
              <div className="field">
                <label htmlFor="unassigned-target-division">Division de destination</label>
                <select
                  id="unassigned-target-division"
                  value={assignmentDivisionId}
                  disabled={pending}
                  onChange={(event) => setAssignmentDivisionId(event.target.value)}
                >
                  <option value="">Sélectionner une division</option>
                  {allDepartments.filter((division) => division.isActive !== false).map((division) => (
                    <option key={division.id} value={division.id}>{division.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <p style={{ fontSize: 12, color: "#75827a" }}>
                Aucune autre division active n'est disponible dans votre périmètre. Les agents restent non affectés.
              </p>
            )}
            <footer>
              <button
                type="button"
                className="button"
                disabled={pending}
                onClick={() => setUnassignedPersonnel(null)}
              >
                Fermer
              </button>
              <button
                type="button"
                className="button primary"
                disabled={pending || !assignmentDivisionId || unassignedPersonnel.length === 0 || !allDepartments.some((division) => division.isActive !== false)}
                onClick={() => void handleAssignUnassigned()}
              >
                {pending ? "Affectation…" : "Assigner à une division"}
              </button>
            </footer>
          </Modal>
        )}
      </AnimatePresence>

      {/* Confirmation Dialog for Status Change */}
      <AnimatePresence>
        {confirmToggle && (
          <Confirm
            key="confirm-dept-toggle"
            title={
              confirmToggle.isActive !== false
                ? `Désactiver la division « ${confirmToggle.name} » ?`
                : `Réactiver la division « ${confirmToggle.name} » ?`
            }
            text={
              confirmToggle.isActive !== false
                ? "Cette division sera marquée comme inactive. Elle ne pourra plus être sélectionnée pour de nouveaux agents."
                : "Cette division redeviendra active et pourra à nouveau recevoir de nouveaux agents."
            }
            close={() => setConfirmToggle(null)}
            confirm={() => void handleToggleStatus(confirmToggle)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
