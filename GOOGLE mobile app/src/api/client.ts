import type {
  AdminSnapshot,
  AttendanceRecord,
  BankTransaction,
  CancellationRequest,
  EmployeeRecord,
  ErpOrder,
  NotificationItem,
  PosReport,
  PosSession,
  ReportPeriod,
  SessionReport,
} from "../types/erp";

function resolveDefaultApiBase(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE;
  if (configured) return configured.replace(/\/$/, "");
  if (
    typeof window !== "undefined" &&
    window.location?.origin &&
    window.location.origin.startsWith("http")
  ) {
    return window.location.origin.replace(/\/$/, "");
  }
  return "http://77.216.217.129";
}

export const DEFAULT_API_BASE = resolveDefaultApiBase();

export const DEFAULT_TENANT_ID = process.env.EXPO_PUBLIC_TENANT_ID || "tenant_001";

const REQUEST_TIMEOUT_MS = 15000;

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface ApiConfig {
  baseUrl?: string;
  tenantId?: string;
  token: string;
}

async function requestJson<T>(
  url: string,
  options: RequestInit & { token?: string; timeoutMs?: number } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...((options.headers as Record<string, string>) || {}),
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const response = await fetch(url, {
      ...options,
      headers,
      signal: options.signal ?? controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        (payload as { detail?: string; error?: string })?.detail ||
        (payload as { error?: string })?.error ||
        `Request failed (${response.status})`;
      throw new ApiError(message, response.status);
    }
    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as { name?: string })?.name === "AbortError") {
      throw new ApiError("Request timed out. Check your connection and try again.", 0);
    }
    throw new ApiError(err instanceof Error ? err.message : "Network error", 0);
  } finally {
    clearTimeout(timeoutId);
  }
}

function resolve(config: { baseUrl?: string; tenantId?: string }) {
  return {
    baseUrl: (config.baseUrl || DEFAULT_API_BASE).replace(/\/$/, ""),
    tenantId: config.tenantId || DEFAULT_TENANT_ID,
  };
}

export async function loginWithPin(pin: string, baseUrl = DEFAULT_API_BASE, tenantId = DEFAULT_TENANT_ID) {
  const url = `${baseUrl.replace(/\/$/, "")}/api/auth/${tenantId}/pin-login`;
  return requestJson<{ access_token: string; token_type: string; user: Record<string, unknown> }>(url, {
    method: "POST",
    body: JSON.stringify({ pin }),
  });
}

export async function loadAdminSnapshot(config: ApiConfig): Promise<AdminSnapshot> {
  const { baseUrl, tenantId } = resolve(config);
  const { token } = config;

  const [report, waiterReport, activeRes, sessionsRes, notificationsRes, cancelsRes, txRes, kdsRes] =
    await Promise.all([
      requestJson<PosReport>(`${baseUrl}/api/reports/pos/${tenantId}`, { token }),
      requestJson<PosReport>(`${baseUrl}/api/reports/pos/${tenantId}?period=daily`, { token }),
      requestJson<{ session: PosSession | null }>(`${baseUrl}/api/pos/${tenantId}/sessions/active`, { token }),
      requestJson<{ sessions: PosSession[] }>(`${baseUrl}/api/pos/${tenantId}/sessions`, { token }),
      requestJson<{ notifications: NotificationItem[] }>(`${baseUrl}/api/notifications/${tenantId}?unread_only=true`, { token }),
      requestJson<{ requests: CancellationRequest[] }>(`${baseUrl}/api/cancellation-requests/${tenantId}`, { token }),
      requestJson<{ transactions: BankTransaction[] }>(`${baseUrl}/api/reports/transactions/${tenantId}`, { token }),
      requestJson<{ orders: ErpOrder[] }>(`${baseUrl}/api/kds/${tenantId}/orders`, { token }),
    ]);

  let sessionReport: SessionReport | null = null;
  if (activeRes.session?.id) {
    sessionReport = await requestJson<SessionReport>(
      `${baseUrl}/api/pos/${tenantId}/sessions/${encodeURIComponent(activeRes.session.id)}/report`,
      { token }
    );
  }

  return {
    report,
    waiterReport,
    session: activeRes.session || null,
    sessionReport,
    sessions: sessionsRes.sessions || [],
    notifications: notificationsRes.notifications || [],
    cancellations: cancelsRes.requests || [],
    transactions: txRes.transactions || [],
    kitchenOrders: kdsRes.orders || [],
  };
}

export async function loadPeriodReport(config: ApiConfig, period: ReportPeriod): Promise<PosReport> {
  const { baseUrl, tenantId } = resolve(config);
  return requestJson<PosReport>(`${baseUrl}/api/reports/pos/${tenantId}?period=${period}`, { token: config.token });
}

export async function loadSalesDetails(config: ApiConfig, fromDate: string, toDate: string): Promise<PosReport> {
  const { baseUrl, tenantId } = resolve(config);
  const query = `from_date=${encodeURIComponent(fromDate)}&to_date=${encodeURIComponent(toDate)}`;
  return requestJson<PosReport>(`${baseUrl}/api/reports/pos/${tenantId}?${query}`, { token: config.token });
}

export async function loadPosSessionReport(config: ApiConfig, sessionId: string): Promise<SessionReport> {
  const { baseUrl, tenantId } = resolve(config);
  return requestJson<SessionReport>(
    `${baseUrl}/api/pos/${tenantId}/sessions/${encodeURIComponent(sessionId)}/report`,
    { token: config.token }
  );
}

export async function loadBankTransactions(config: ApiConfig, sessionId = ""): Promise<BankTransaction[]> {
  const { baseUrl, tenantId } = resolve(config);
  const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
  const data = await requestJson<{ transactions: BankTransaction[] }>(
    `${baseUrl}/api/reports/transactions/${tenantId}${query}`,
    { token: config.token }
  );
  return data.transactions || [];
}

export async function reconcileBankTransaction(
  config: ApiConfig,
  paymentId: number,
  action: "verify" | "not-received",
  note = ""
) {
  const { baseUrl, tenantId } = resolve(config);
  const endpoint = action === "verify" ? "bank-verify" : "bank-not-received";
  return requestJson(`${baseUrl}/api/reports/transactions/${tenantId}/${paymentId}/${endpoint}`, {
    method: "POST",
    token: config.token,
    body: JSON.stringify({ note }),
  });
}

export async function loadCancellationHistory(config: ApiConfig, days = 7): Promise<CancellationRequest[]> {
  const { baseUrl, tenantId } = resolve(config);
  const data = await requestJson<{ requests: CancellationRequest[] }>(
    `${baseUrl}/api/cancellation-requests/${tenantId}/history?days=${days}`,
    { token: config.token }
  );
  return data.requests || [];
}

export async function decideCancellation(
  config: ApiConfig,
  requestId: string,
  approve: boolean,
  note = ""
) {
  const { baseUrl, tenantId } = resolve(config);
  return requestJson(`${baseUrl}/api/cancellation-requests/${tenantId}/${encodeURIComponent(requestId)}/decision`, {
    method: "POST",
    token: config.token,
    body: JSON.stringify({ approve, note }),
  });
}

export async function loadKitchenOrders(config: ApiConfig): Promise<ErpOrder[]> {
  const { baseUrl, tenantId } = resolve(config);
  const data = await requestJson<{ orders: ErpOrder[] }>(`${baseUrl}/api/kds/${tenantId}/orders`, {
    token: config.token,
  });
  return data.orders || [];
}

export async function updateKitchenOrderStatus(config: ApiConfig, orderId: number | string, status: string) {
  const { baseUrl, tenantId } = resolve(config);
  return requestJson(`${baseUrl}/api/kds/${tenantId}/orders/${orderId}/status`, {
    method: "PATCH",
    token: config.token,
    body: JSON.stringify({ status }),
  });
}

export async function loadHrData(config: ApiConfig, period: ReportPeriod = "daily", date?: string) {
  const { baseUrl, tenantId } = resolve(config);
  const query = `?period=${period}${date ? `&attendance_date=${encodeURIComponent(date)}` : ""}`;
  const [empData, attData] = await Promise.all([
    requestJson<{ employees: EmployeeRecord[] }>(`${baseUrl}/api/employees/${tenantId}/report`, { token: config.token }),
    requestJson<{ records: AttendanceRecord[] }>(`${baseUrl}/api/attendance/${tenantId}/report${query}`, { token: config.token }),
  ]);
  return {
    employees: empData.employees || [],
    attendance: attData.records || [],
  };
}

export function getKdsWebSocketUrl(token: string, baseUrl = DEFAULT_API_BASE, tenantId = DEFAULT_TENANT_ID): string {
  const wsBase = baseUrl.replace(/\/$/, "").replace(/^http/, "ws");
  return `${wsBase}/ws/kds/${tenantId}?access_token=${encodeURIComponent(token)}`;
}
