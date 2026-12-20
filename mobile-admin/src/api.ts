export type AdminApiConfig = {
  baseUrl: string;
  tenantId: string;
  token: string;
};

export async function loadAdminSnapshot({ baseUrl, tenantId, token }: AdminApiConfig) {
  const headers = { Authorization: `Bearer ${token}` };
  const [reportResponse, waiterReportResponse, sessionResponse, sessionsResponse, notificationsResponse, cancellationsResponse] = await Promise.all([
    fetch(`${baseUrl}/api/reports/pos/${tenantId}`, { headers }),
    fetch(`${baseUrl}/api/reports/pos/${tenantId}?period=daily`, { headers }),
    fetch(`${baseUrl}/api/pos/${tenantId}/sessions/active`, { headers }),
    fetch(`${baseUrl}/api/pos/${tenantId}/sessions`, { headers }),
    fetch(`${baseUrl}/api/notifications/${tenantId}?unread_only=true`, { headers }),
    fetch(`${baseUrl}/api/cancellation-requests/${tenantId}`, { headers }),
  ]);
  const report = await reportResponse.json().catch(() => ({}));
  const waiterReport = await waiterReportResponse.json().catch(() => ({}));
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
  if (!waiterReportResponse.ok) throw new Error(waiterReport.detail || 'Waiter report could not be loaded.');
  if (!sessionResponse.ok) throw new Error(session.detail || 'Register session could not be loaded.');
  if (!sessionsResponse.ok) throw new Error(sessions.detail || 'Session history could not be loaded.');
  if (!notificationsResponse.ok) throw new Error(notifications.detail || 'Alerts could not be loaded.');
  if (!cancellationsResponse.ok) throw new Error(cancellations.detail || 'Cancellation requests could not be loaded.');
  return {
    report,
    waiterReport,
    session: session.session || null,
    sessionReport,
    sessions: sessions.sessions || [],
    notifications: notifications.notifications || [],
    cancellations: cancellations.requests || [],
  };
}

export async function loadPeriodReport({ baseUrl, tenantId, token, period }: AdminApiConfig & { period: 'daily' | 'weekly' | 'monthly' }) {
  const response = await fetch(`${baseUrl}/api/reports/pos/${tenantId}?period=${period}`, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || 'Waiter report could not be loaded.');
  return payload;
}

export async function loadPosSessionReport({ baseUrl, tenantId, token, sessionId }: AdminApiConfig & { sessionId: string }) {
  const response = await fetch(`${baseUrl}/api/pos/${tenantId}/sessions/${encodeURIComponent(sessionId)}/report`, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || 'POS session report could not be loaded.');
  return payload;
}

export async function loadCancellationHistory({ baseUrl, tenantId, token, days = 7 }: AdminApiConfig & { days?: number }) {
  const response = await fetch(`${baseUrl}/api/cancellation-requests/${tenantId}/history?days=${days}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || "Cancellation history could not be loaded.");
  return payload.requests || [];
}

export async function decideItemCancellation({ baseUrl, tenantId, token, requestId, approve, note = "" }: AdminApiConfig & { requestId: string; approve: boolean; note?: string }) {
  const response = await fetch(`${baseUrl}/api/cancellation-requests/${tenantId}/${encodeURIComponent(requestId)}/decision`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ approve, note }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || "Cancellation decision could not be saved.");
  return payload;
}

export async function loadSalesDetails({ baseUrl, tenantId, token, fromDate, toDate }: AdminApiConfig & { fromDate: string; toDate: string }) {
  const query = `from_date=${encodeURIComponent(fromDate)}&to_date=${encodeURIComponent(toDate)}`;
  const response = await fetch(`${baseUrl}/api/reports/pos/${tenantId}?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || 'Sales details could not be loaded.');
  return payload;
}

export async function loadAttendanceReport({ baseUrl, tenantId, token, date, period = 'daily' }: AdminApiConfig & { date?: string; period?: 'daily' | 'weekly' | 'monthly' }) {
  const query = `?period=${period}${date ? `&attendance_date=${encodeURIComponent(date)}` : ''}`;
  const response = await fetch(`${baseUrl}/api/attendance/${tenantId}/report${query}`, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || 'Attendance report could not be loaded.');
  return payload;
}

export async function loadKitchenOrders({ baseUrl, tenantId, token }: AdminApiConfig) {
  const response = await fetch(`${baseUrl}/api/kds/${tenantId}/orders`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || 'Kitchen display could not be loaded.');
  return payload;
}

export async function loadBankTransactions({ baseUrl, tenantId, token, sessionId = "" }: AdminApiConfig & { sessionId?: string }) {
  const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
  const response = await fetch(`${baseUrl}/api/reports/transactions/${tenantId}${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || "Bank transactions could not be loaded.");
  return payload;
}

export async function reconcileBankTransaction({ baseUrl, tenantId, token, paymentId, action, note = "" }: AdminApiConfig & { paymentId: number; action: "verify" | "not-received"; note?: string }) {
  const endpoint = action === "verify" ? "bank-verify" : "bank-not-received";
  const response = await fetch(`${baseUrl}/api/reports/transactions/${tenantId}/${paymentId}/${endpoint}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ note }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || "Payment reconciliation failed.");
  return payload;
}
