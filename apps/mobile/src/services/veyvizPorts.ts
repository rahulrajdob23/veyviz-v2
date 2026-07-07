export type AuthSession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
};

export type VeyvizApiPorts = {
  signIn(input: { organization?: string; email: string; password: string }): Promise<AuthSession>;
  verifyMfa(input: { challengeId: string; code: string }): Promise<AuthSession>;
  listSites(session: AuthSession): Promise<unknown[]>;
  getDashboard(session: AuthSession, siteId: string): Promise<unknown>;
  getAlerts(session: AuthSession, siteId: string): Promise<unknown[]>;
  getAlertDetail(session: AuthSession, alertId: string): Promise<unknown>;
  getCameras(session: AuthSession, siteId: string): Promise<unknown[]>;
  getCameraDetail(session: AuthSession, cameraId: string): Promise<unknown>;
  getLnprVisits(session: AuthSession, siteId: string): Promise<unknown[]>;
  getVehicleHistory(session: AuthSession, plate: string): Promise<unknown[]>;
  getRecordings(session: AuthSession, siteId: string): Promise<unknown[]>;
  startExport(session: AuthSession, recordingId: string): Promise<unknown>;
};

export function createUnwiredVeyvizApi(): VeyvizApiPorts {
  const pending = async () => {
    throw new Error('Veyviz API is intentionally not wired in the Phase 1 exact-screen preview.');
  };

  return {
    signIn: pending,
    verifyMfa: pending,
    listSites: pending,
    getDashboard: pending,
    getAlerts: pending,
    getAlertDetail: pending,
    getCameras: pending,
    getCameraDetail: pending,
    getLnprVisits: pending,
    getVehicleHistory: pending,
    getRecordings: pending,
    startExport: pending,
  };
}
