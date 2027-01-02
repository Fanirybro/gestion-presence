import axios from "axios";

// Base URL pour le backend Express
// En dev avec Vite proxy ou backend direct : "/api/v1/face-recognition"
const API_BASE_URL =
  import.meta.env.VITE_API_URL
    ? `${import.meta.env.VITE_API_URL}/v1/face-recognition`
    : "/api/v1/face-recognition";

const client = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
  timeout: 15000,
});

export const faceApi = {
  // 
  async checkHealth() {
    const res = await client.get("/health");
    return res.data;
  },

  // 
  async enrollFace(personnelId, imageBase64) {
    const res = await client.post("/enroll", {
      personnel_id: personnelId,
      image: imageBase64,
    });
    return res.data;
  },

  async startChallenge(imageDigest) {
    const res = await client.post("/challenge", { imageDigest }, { timeout: 40000 });
    return res.data;
  },

  async checkIn(challengeToken, image, frames) {
    const res = await client.post("/check-in", { challengeToken, image, frames }, { timeout: 40000 });
    return res.data;
  },

  // 
  async getPersonnel() {
    const res = await client.get(`/personnel`);
    return res.data.personnel || res.data.users || [];
  },

  // 
  async getUsers() {
    return this.getPersonnel();
  },

  // 
  async deleteFaceProfile(personnelId) {
    const res = await client.delete(`/personnel/${personnelId}`);
    return res.data;
  },

  // 
  async getAttendances(limit = 20) {
    const searchParams = new URLSearchParams({ limit: String(limit) });
    const res = await client.get(`/attendances?${searchParams.toString()}`);
    return res.data.attendances || [];
  },

  // 
  async getRecentAttendances(limit = 20) {
    return this.getAttendances(limit);
  },
};

export default faceApi;
