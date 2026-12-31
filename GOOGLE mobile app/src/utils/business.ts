import type { BankTransaction, ErpOrder, GroupedBankEvent } from "../types/erp";

const PAYMENT_METHOD_ALIASES: Record<string, string> = {
  visa: "Card",
  mastercard: "Yagout",
  "cbe birr": "CBE",
  "commercial bank of ethiopia": "CBE",
  "cbe mobile banking": "CBE",
  "abyssinia": "Abyssinia Bank",
  "abyssinia mobile banking": "Abyssinia Bank",
  "tele birr": "Telebirr",
  "tele-birr": "Telebirr",
};

export const BANK_FILTER_METHODS = [
  "CBE",
  "Telebirr",
  "Abyssinia Bank",
  "Yagout",
  "Other Bank",
  "Card",
] as const;

export function canonicalPaymentMethod(method: unknown): string {
  const raw = String(method || "").trim();
  return PAYMENT_METHOD_ALIASES[raw.toLowerCase()] || raw || "Unknown";
}

export function bankReconciliationStatus(payment: BankTransaction): "received" | "not_received" | "pending" {
  const metadataStatus = payment.metadata?.bank_reconciliation_status;
  const raw = String(payment.bank_reconciliation_status ?? payment.bank_verification_status ?? metadataStatus ?? "pending").toLowerCase();
  if (raw === "received" || raw === "verified") return "received";
  if (raw === "not_received" || raw === "not received") return "not_received";
  return "pending";
}

export function formatCurrency(value: unknown): string {
  const amount = Number(value || 0);
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe)} Br`;
}

export function formatTime(value: unknown): string {
  if (!value) return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatShortDate(value: unknown): string {
  if (!value) return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString([], { day: "2-digit", month: "short" });
}

export function formatElapsed(value: unknown, nowMs: number = Date.now()): string {
  if (!value) return "—";
  const sent = new Date(String(value));
  if (Number.isNaN(sent.getTime())) return "—";
  const seconds = Math.max(0, Math.floor((nowMs - sent.getTime()) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remSec = seconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}m ${String(remSec).padStart(2, "0")}s`;
}

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function calculateOrderTotal(order: ErpOrder | null | undefined): number {
  if (!order) return 0;
  if (typeof order.total === "number" && Number.isFinite(order.total)) {
    return Math.round(order.total * 100) / 100;
  }
  let total = (order.items || []).reduce((sum, item) => {
    if (item?.is_cancelled) return sum;
    const price = Number(item?.price || 0);
    const qty = Number(item?.qty || 0);
    const discount = Number(item?.discount || 0);
    return sum + price * qty * (1 - discount / 100);
  }, 0);
  const orderDiscount = Number(order.order_discount || 0);
  const serviceChargeRate = Number(order.service_charge_rate || 0);
  if (orderDiscount) total *= 1 - orderDiscount / 100;
  if (serviceChargeRate) total *= 1 + serviceChargeRate / 100;
  return Number.isFinite(total) ? Math.round(total * 100) / 100 : 0;
}

export function isActiveKitchenStatus(status: unknown): boolean {
  return ["queued", "preparing", "ready"].includes(String(status || "").toLowerCase());
}

/**
 * Group split/multi-ticket payments by payment_event_id so each reconciliation
 * row matches a single real-world transfer on the bank statement.
 */
export function groupBankEvents(payments: BankTransaction[]): GroupedBankEvent[] {
  const map = new Map<
    string,
    {
      payment_event_id: string;
      payment_ids: number[];
      ticket_numbers: string[];
      method: string;
      amount: number;
      received_amount: number;
      tip_amount: number;
      allReceived: boolean;
      anyNotReceived: boolean;
      table_label: string;
      waiter_name: string;
      created_at: string;
    }
  >();

  for (const payment of payments || []) {
    const eventId = String(payment.payment_event_id || `payment-row-${payment.id}`);
    const existing = map.get(eventId);
    const ticket = String(payment.order_ref || payment.order_ticket || payment.order_id || "");
    const method = canonicalPaymentMethod(payment.method);
    const status = bankReconciliationStatus(payment);
    const isReceived = status === "received";
    const isNotReceived = status === "not_received";

    if (!existing) {
      map.set(eventId, {
        payment_event_id: eventId,
        payment_ids: [Number(payment.id)],
        ticket_numbers: ticket ? [ticket] : [],
        method,
        amount: Number(payment.amount || 0),
        received_amount: Number(payment.received_amount ?? payment.amount ?? 0),
        tip_amount: Number(payment.tip_amount || 0),
        allReceived: isReceived,
        anyNotReceived: status === "not_received",
        table_label: String(payment.table_name || payment.table_number || "Walk-in"),
        waiter_name: String(payment.waiter_name || "Unassigned"),
        created_at: String(payment.created_at || ""),
      });
    } else {
      existing.payment_ids.push(Number(payment.id));
      existing.amount += Number(payment.amount || 0);
      existing.received_amount = Math.max(
        existing.received_amount,
        Number(payment.received_amount ?? payment.amount ?? 0)
      );
      existing.tip_amount = Math.max(existing.tip_amount, Number(payment.tip_amount || 0));
      existing.allReceived = existing.allReceived && isReceived;
      existing.anyNotReceived = existing.anyNotReceived || status === "not_received";
      if (ticket && !existing.ticket_numbers.includes(ticket)) {
        existing.ticket_numbers.push(ticket);
      }
      if (String(payment.created_at || "") > existing.created_at) {
        existing.created_at = String(payment.created_at || "");
      }
    }
  }

  return Array.from(map.values())
    .map((entry) => ({
      payment_event_id: entry.payment_event_id,
      payment_ids: entry.payment_ids,
      ticket_numbers: entry.ticket_numbers,
      method: entry.method,
      amount: Math.round(entry.amount * 100) / 100,
      received_amount: Math.round(entry.received_amount * 100) / 100,
      tip_amount: Math.round(entry.tip_amount * 100) / 100,
      reconciliation_status: entry.allReceived
        ? ("received" as const)
        : entry.anyNotReceived
          ? ("not_received" as const)
          : ("pending" as const),
      table_label: entry.table_label,
      waiter_name: entry.waiter_name,
      created_at: entry.created_at,
    }))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}
