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
  InventoryReport,
  MessageConversation,
  MessageRecipient,
  MessageRecord,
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
  return "https://77.216.217.129";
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

export async function loadAdminSnapshot(config: ApiConfig, previous?: AdminSnapshot): Promise<AdminSnapshot> {
  const { baseUrl, tenantId } = resolve(config);
  const { token } = config;
  const syncWarnings: string[] = [];
  const safeRequest = async <T,>(request: Promise<T>, fallback: T, label: string): Promise<T> => {
    try {
      return await request;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error;
      syncWarnings.push(label);
      return fallback;
    }
  };

  const [report, waiterReport, activeRes, sessionsRes, notificationsRes, conversationsRes, cancelsRes, txRes, kdsRes, inventoryRes] =
    await Promise.all([
      safeRequest(requestJson<PosReport>(`${baseUrl}/api/reports/pos/${tenantId}`, { token }), previous?.report || {}, "POS report"),
      safeRequest(requestJson<PosReport>(`${baseUrl}/api/reports/pos/${tenantId}?period=daily`, { token }), previous?.waiterReport || {}, "Daily POS report"),
      safeRequest(requestJson<{ session: PosSession | null }>(`${baseUrl}/api/pos/${tenantId}/sessions/active`, { token }), { session: previous?.session || null }, "Active session"),
      safeRequest(requestJson<{ sessions: PosSession[] }>(`${baseUrl}/api/pos/${tenantId}/sessions`, { token }), { sessions: previous?.sessions || [] }, "Session history"),
      safeRequest(requestJson<{ notifications: NotificationItem[] }>(`${baseUrl}/api/notifications/${tenantId}`, { token }), { notifications: previous?.notifications || [] }, "Alerts"),
      safeRequest(requestJson<{ conversations: MessageConversation[] }>(`${baseUrl}/api/messages/${tenantId}/conversations`, { token }), { conversations: previous?.conversations || [] }, "Messages"),
      safeRequest(requestJson<{ requests: CancellationRequestApiRow[] }>(`${baseUrl}/api/cancellation-requests/${tenantId}`, { token }), { requests: previous?.cancellations || [] }, "Cancellations"),
      safeRequest(requestJson<{ transactions: BankTransaction[] }>(`${baseUrl}/api/reports/transactions/${tenantId}`, { token }), { transactions: previous?.transactions || [] }, "Payments"),
      safeRequest(requestJson<{ orders: ErpOrder[] }>(`${baseUrl}/api/kds/${tenantId}/orders`, { token }), { orders: previous?.kitchenOrders || [] }, "Kitchen orders"),
      safeRequest(requestJson<InventoryReport>(`${baseUrl}/api/inventory/${tenantId}/report`, { token }), previous?.inventory || null, "Inventory"),
    ]);

  const cancellations = normalizeCancellationRequests(cancelsRes.requests || []);

  const latestSession = [...(sessionsRes.sessions || [])].sort(
    (a, b) => new Date(b.opened_at || 0).getTime() - new Date(a.opened_at || 0).getTime()
  )[0];
  const reportSession = activeRes.session || latestSession || null;

  return {
    report,
    waiterReport,
    session: activeRes.session || null,
    sessionReport: previous?.sessionReport?.session?.id === reportSession?.id ? previous.sessionReport : null,
    sessions: sessionsRes.sessions || [],
    notifications: notificationsRes.notifications || [],
    conversations: conversationsRes.conversations || [],
    cancellations,
    transactions: txRes.transactions || [],
    kitchenOrders: kdsRes.orders || [],
    inventory: inventoryRes,
    syncWarnings,
  };
}

export async function loadLatestSessionReport(
  config: ApiConfig,
  activeSession: PosSession | null,
  sessions: PosSession[]
): Promise<SessionReport | null> {
  const latestSession = [...sessions].sort(
    (a, b) => new Date(b.opened_at || 0).getTime() - new Date(a.opened_at || 0).getTime()
  )[0];
  const session = activeSession || latestSession;
  return session?.id ? loadPosSessionReport(config, session.id) : null;
}

type CancellationRequestApiRow = Partial<CancellationRequest> & {
  request?: Partial<CancellationRequest> & {
    requested_by_name?: string;
    requested_at?: string;
    decision_note?: string;
    decided_by_name?: string;
  };
  order?: ErpOrder;
  requested_by_name?: string;
  requested_at?: string;
  decision_note?: string;
  decided_by_name?: string;
};

function normalizeCancellationRequests(rows: CancellationRequestApiRow[]): CancellationRequest[] {
  return rows.flatMap((row) => {
    const request = row.request || row;
    const id = String(request.id || "");
    if (!id) return [];
    return [{
      ...request,
      id,
      order_id: request.order_id ?? row.order?.id ?? "",
      order: request.order || row.order,
      item: request.item,
      line_id: request.line_id || request.item?.line_id,
      session_id: request.session_id || "",
      ticket_number: request.ticket_number || request.order?.session_ticket_number || row.order?.session_ticket_number,
      table_number: request.table_number || row.order?.table_number || "",
      table_name: request.table_name || row.table_name || row.order?.table_name || row.order?.table_number || "Walk-in",
      waiter_name: request.waiter_name || row.waiter_name || row.order?.waiter_name || "",
      reason: request.reason || "",
      requested_by: request.requested_by || request.requested_by_name || row.requested_by_name || row.waiter_name || "Staff",
      status: request.status || "pending",
      note: request.note || request.decision_note || row.decision_note || "",
      decision_note: request.decision_note || row.decision_note || "",
      decided_by: request.decided_by || request.decided_by_name || row.decided_by_name || "",
      decided_at: request.decided_at || "",
      requested_at: request.requested_at || row.requested_at || request.created_at || "",
      created_at: request.created_at || request.requested_at || row.requested_at || "",
    }];
  });
}

export async function loadCancellationRequests(config: ApiConfig): Promise<CancellationRequest[]> {
  const { baseUrl, tenantId } = resolve(config);
  const data = await requestJson<{ requests: CancellationRequestApiRow[] }>(
    `${baseUrl}/api/cancellation-requests/${tenantId}`,
    { token: config.token }
  );
  return normalizeCancellationRequests(data.requests || []);
}

export function getPosWebSocketUrl(token: string, baseUrl = DEFAULT_API_BASE, tenantId = DEFAULT_TENANT_ID): string {
  return `${baseUrl.replace(/\/$/, "").replace(/^http/, "ws")}/ws/pos/${encodeURIComponent(tenantId)}?access_token=${encodeURIComponent(token)}`;
}

export async function loadMessageRecipients(config: ApiConfig): Promise<MessageRecipient[]> {
  const { baseUrl, tenantId } = resolve(config);
  const result = await requestJson<{ users: MessageRecipient[] }>(
    `${baseUrl}/api/messages/${tenantId}/users`,
    { token: config.token }
  );
  return result.users || [];
}

export async function loadMessageConversations(config: ApiConfig): Promise<MessageConversation[]> {
  const { baseUrl, tenantId } = resolve(config);
  const result = await requestJson<{ conversations: MessageConversation[] }>(
    `${baseUrl}/api/messages/${tenantId}/conversations`,
    { token: config.token }
  );
  return result.conversations || [];
}

export async function loadMessageThread(config: ApiConfig, conversationId: string): Promise<{ conversation: MessageConversation; messages: MessageRecord[] }> {
  const { baseUrl, tenantId } = resolve(config);
  const result = await requestJson<{ conversation: MessageConversation; messages: MessageRecord[] }>(
    `${baseUrl}/api/messages/${tenantId}/conversations/${encodeURIComponent(conversationId)}`,
    { token: config.token }
  );
  return { conversation: result.conversation, messages: result.messages || [] };
}

export async function startMessageConversation(config: ApiConfig, recipientUserId: string, body: string): Promise<string> {
  const { baseUrl, tenantId } = resolve(config);
  const result = await requestJson<{ conversation: MessageConversation }>(
    `${baseUrl}/api/messages/${tenantId}/conversations`,
    {
      method: "POST",
      token: config.token,
      body: JSON.stringify({ recipient_user_id: recipientUserId, body }),
    }
  );
  return result.conversation.id;
}

export async function sendMessage(config: ApiConfig, conversationId: string, body: string): Promise<MessageRecord> {
  const { baseUrl, tenantId } = resolve(config);
  const result = await requestJson<{ message: MessageRecord }>(
    `${baseUrl}/api/messages/${tenantId}/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: "POST", token: config.token, body: JSON.stringify({ body }) }
  );
  return result.message;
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
  const data = await requestJson<{ requests: CancellationRequestApiRow[] }>(
    `${baseUrl}/api/cancellation-requests/${tenantId}/history?days=${days}`,
    { token: config.token }
  );
  return normalizeCancellationRequests(data.requests || []);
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

export async function updateKitchenItemStatus(config: ApiConfig, orderId: number | string, itemIndex: number, status: string) {
  const { baseUrl, tenantId } = resolve(config);
  return requestJson(`${baseUrl}/api/orders/${tenantId}/${orderId}/items/${itemIndex}/status`, {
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
