export type AdminApiConfig = {
  baseUrl: string;
  tenantId: string;
  token: string;
};

export async function loadAdminSnapshot({ baseUrl, tenantId, token }: AdminApiConfig) {
  const headers = { Authorization: `Bearer ${token}` };
  const [reportResponse, sessionResponse, sessionsResponse, notificationsResponse, cancellationsResponse] = await Promise.all([
    fetch(`${baseUrl}/api/reports/pos/${tenantId}?business_date=today`, { headers }),
    fetch(`${baseUrl}/api/pos/${tenantId}/sessions/active`, { headers }),
    fetch(`${baseUrl}/api/pos/${tenantId}/sessions`, { headers }),
    fetch(`${baseUrl}/api/notifications/${tenantId}?unread_only=true`, { headers }),
    fetch(`${baseUrl}/api/cancellation-requests/${tenantId}`, { headers }),
  ]);
  const report = await reportResponse.json().catch(() => ({}));
  const session = await sessionResponse.json().catch(() => ({}));
  const sessions = await sessionsResponse.json().catch(() => ({}));
  const notifications = await notificationsResponse.json().catch(() => ({}));
  const cancellations = await cancellationsResponse.json().catch(() => ({}));
  let sessionReport: any = null;
  if (session.session?.id) {
    const sessionReportResponse = await fetch(`${baseUrl}/api/pos/${tenantId}/sessions/${encodeURIComponent(session.session.id)}/report`, { headers });
    sessionReport = await sessionReportResponse.json().catch(() => ({}));
    if (!sessionReportResponse.ok) throw new Error(sessionReport.detail || 'Live session orders could not be loaded.');
  }
  if (!reportResponse.ok) throw new Error(report.detail || 'Report could not be loaded.');
  if (!sessionResponse.ok) throw new Error(session.detail || 'Register session could not be loaded.');
  if (!sessionsResponse.ok) throw new Error(sessions.detail || 'Session history could not be loaded.');
  if (!notificationsResponse.ok) throw new Error(notifications.detail || 'Alerts could not be loaded.');
  if (!cancellationsResponse.ok) throw new Error(cancellations.detail || 'Cancellation requests could not be loaded.');
  return {
    report,
    session: session.session || null,
    sessionReport,
    sessions: sessions.sessions || [],
    notifications: notifications.notifications || [],
    cancellations: cancellations.requests || [],
  };
}
