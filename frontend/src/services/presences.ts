
import { apiClient } from "./api";
import type { Attendance } from "../types";

export type PresenceRecord = Attendance & {
  arrivalDate: string;
  departureDate: string;
  version: string;
};

export const presencesApi = {
  list: (start: string, end: string) =>
    apiClient.get<{ attendance: PresenceRecord[] }>(`/presences?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`),
  report: (start: string, end: string) =>
    apiClient.get<{ attendance: Attendance[] }>(`/presences/rapport?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`),
  get: (id: string) => apiClient.get<{ attendance: PresenceRecord }>(`/presences/${id}`),
  justify: (id: string, body: { reason: string; version: string }) =>
    apiClient.post<{ attendance: PresenceRecord }>(`/presences/${id}/justify`, body),
};
