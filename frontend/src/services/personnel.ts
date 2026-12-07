import { apiClient } from "./api";
import { hasOperationalScope, hasPermission, type Agent, type AdministrativeMetadata, type User } from "../types";
import { settingsApi, mapSettings } from "./settings";

export interface Personnel {
  id: string;
  organisation_id: string;
  division_id?: string | null;
  departement_id?: string | null;
  division_nom?: string;
  departement_nom?: string;
  utilisateur_id: string | null;
  nom: string;
  prenom: string;
  date_naissance: string;
  date_embauche: string | null;
  poste: string | null;
  actif: boolean;
  is_enrolled?: boolean;
  enrolled_at?: string | null;
  metadata?: AdministrativeMetadata;
  created_at: string;
  updated_at: string;
}

type PersonnelDirectoryEntry = Pick<Personnel, "id" | "nom" | "prenom" | "division_id" | "division_nom" | "actif" | "poste">
  & Partial<Personnel>;

export type PersonnelInput = {
  division_id?: string;
  departement_id?: string;
  utilisateur_id?: string | null;
  nom: string;
  prenom: string;
  date_naissance: string;
  date_embauche?: string | null;
  poste?: string | null;
  actif?: boolean;
  metadata?: AdministrativeMetadata;
};

export interface DivisionResponsable {
  id: string;
  nom: string;
  prenom: string;
  email: string;
}

export interface Division {
  id: string;
  nom: string;
  actif: boolean;
  responsables?: DivisionResponsable[];
}

export type Departement = Division;

export interface PersonnelMember {
  id: string;
  nom: string;
  prenom: string;
  actif: boolean;
}

export const personnelApi = {
  list: () => apiClient.get<{ personnel: Personnel[] }>("/personnels"),
  directory: () =>
    apiClient.get<{ personnel: PersonnelDirectoryEntry[] }>("/personnels/annuaire"),
  create: (body: PersonnelInput) =>
    apiClient.post<{ personnel: Personnel }>("/personnels", body),
  update: (id: string, body: Partial<PersonnelInput>) =>
    apiClient.patch<{ personnel: Personnel }>(`/personnels/${id}`, body),
  delete: (id: string) =>
    apiClient.delete<{ success: boolean; message: string }>(`/personnels/${id}`),
  divisions: () =>
    apiClient.get<{ divisions: Division[]; departements: Division[] }>("/divisions"),
  departments: () =>
    apiClient.get<{ divisions: Division[]; departements: Division[] }>("/divisions"),
  createDivision: (data: string | { nom: string; responsable_ids?: string[] }) =>
    apiClient.post("/divisions", typeof data === "string" ? { nom: data } : data),
  createDepartment: (data: string | { nom: string; responsable_ids?: string[] }) =>
    apiClient.post("/divisions", typeof data === "string" ? { nom: data } : data),
  updateDivision: (id: string, body: { nom?: string; actif?: boolean; responsable_ids?: string[] }) =>
    apiClient.patch(`/divisions/${id}`, body),
  updateDepartment: (id: string, body: { nom?: string; actif?: boolean; responsable_ids?: string[] }) =>
    apiClient.patch(`/divisions/${id}`, body),
  deleteDivision: (id: string, deleteAgents: boolean) =>
    apiClient.delete<{
      success: boolean;
      deletedAgentsCount: number;
      unassignedPersonnel: Array<{ id: string; nom: string; prenom: string; actif: boolean }>;
    }>(`/divisions/${id}`, { deleteAgents }),
  assignPersonnelToDivision: (divisionId: string, personnelIds: string[]) =>
    apiClient.post<{ success: boolean; count: number }>(`/divisions/${divisionId}/assign-personnels`, {
      personnel_ids: personnelIds,
    }),
  members: () =>
    apiClient.get<{ membres: PersonnelMember[] }>("/personnels/membres"),
};

export async function loadPersonnel(user: User | null) {
  const canReadPersonnel = hasPermission(user, "agents");
  const canReadDirectory = ["agents_manage", "agents_badges", "dashboard", "departments", "leaves", "presences", "reports"]
    .some(permission => hasPermission(user, permission));
  const hasScope = hasOperationalScope(user);
  const [people, divisionsRes, parameters] = await Promise.all([
    hasScope && canReadPersonnel ? personnelApi.list()
      : hasScope && canReadDirectory ? personnelApi.directory() : Promise.resolve({ personnel: [] }),
    personnelApi.divisions(),
    settingsApi.get(),
  ]);
  const divs = divisionsRes.divisions || divisionsRes.departements || [];

  return {
    settings: mapSettings(parameters),
    organisation: parameters.organisation,
    schedulesConfigured: parameters.horaires.length === 21,
    agents: people.personnel.map((p): Agent => {
      return {
        id: String(p.id),
        firstName: p.prenom,
        lastName: p.nom,
        departmentId: String(p.division_id ?? p.departement_id ?? ""),
        divisionId: String(p.division_id ?? p.departement_id ?? ""),
        divisionName: p.division_nom || p.departement_nom || "",
        userId: p.utilisateur_id == null ? null : String(p.utilisateur_id),
        birthDate: p.date_naissance ?? "",
        hireDate: p.date_embauche ?? "",
        position: p.poste ?? "",
        isActive: p.actif,
        isEnrolled: Boolean(p.is_enrolled),
        enrolledAt: p.enrolled_at ?? null,
        metadata: p.metadata || {},
        createdAt: p.created_at?.slice(0, 10) ?? "",
        token: "",
      };
    }),
    departments: divs.map((d) => ({
      id: String(d.id),
      name: d.nom,
      isActive: d.actif,
      responsables: d.responsables || [],
    })),
    divisions: divs.map((d) => ({
      id: String(d.id),
      name: d.nom,
      isActive: d.actif,
      responsables: d.responsables || [],
    })),
  };
}
