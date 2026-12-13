export type AdminApiConfig = {
  baseUrl: string;
  tenantId: string;
  token: string;
};

export async function loadAdminSnapshot({ baseUrl, tenantId, token }: AdminApiConfig) {
  const headers = { Authorization: `Bearer ${token}` };
  const [reportResponse, sessionResponse] = await Promise.all([
    fetch(`${baseUrl}/api/reports/pos/${tenantId}`, { headers }),
    fetch(`${baseUrl}/api/pos/${tenantId}/sessions/active`, { headers }),
  ]);
  const report = await reportResponse.json().catch(() => ({}));
  const session = await sessionResponse.json().catch(() => ({}));
  if (!reportResponse.ok) throw new Error(report.detail || 'Report could not be loaded.');
  if (!sessionResponse.ok) throw new Error(session.detail || 'Register session could not be loaded.');
  return { report, session: session.session || null };
}
