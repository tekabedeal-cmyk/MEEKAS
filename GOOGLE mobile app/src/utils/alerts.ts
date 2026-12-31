import type {
  BankTransaction,
  CancellationRequest,
  InventoryReport,
  ScreenKey,
} from "../types/erp";
import { formatCurrency, groupBankEvents } from "./business";

export interface LiveAlert {
  id: string;
  title: string;
  message: string;
  tone: "danger" | "warn";
  icon: "alert-circle-outline" | "warning-outline" | "cube-outline";
  created_at?: string;
  screen: ScreenKey;
}

export function buildLiveAlerts({
  cancellations,
  transactions,
  activeSessionId,
  inventory,
}: {
  cancellations: CancellationRequest[];
  transactions: BankTransaction[];
  activeSessionId?: string;
  inventory: InventoryReport | null;
}): LiveAlert[] {
  const alerts: LiveAlert[] = cancellations
    .filter((request) => String(request.status || "pending").toLowerCase() === "pending")
    .map((request): LiveAlert => ({
      id: `cancellation-${request.id}`,
      title: "Cancellation needs review",
      message: [
        request.item?.name,
        request.table_name || request.table_number ? `Table ${request.table_name || request.table_number}` : undefined,
        request.ticket_number ? `Ticket ${request.ticket_number}` : undefined,
      ].filter(Boolean).join(" · "),
      tone: "danger",
      icon: "alert-circle-outline",
      created_at: request.requested_at || request.created_at,
      screen: "cancellations",
    }));

  if (activeSessionId) {
    const activeSessionTransactions = transactions.filter(
      (transaction) => String(transaction.session_id || "") === String(activeSessionId)
    );
    const pendingTransfers = groupBankEvents(activeSessionTransactions).filter(
      (event) => event.method.toLowerCase() !== "cash" && event.reconciliation_status === "pending"
    );
    for (const event of pendingTransfers) {
      alerts.push({
        id: `bank-${event.payment_event_id}`,
        title: `${event.method} transfer needs verification`,
        message: `${formatCurrency(event.received_amount)} received${event.ticket_numbers.length ? ` · Ticket${event.ticket_numbers.length === 1 ? "" : "s"} ${event.ticket_numbers.join(", ")}` : ""}`,
        tone: "warn",
        icon: "warning-outline",
        created_at: event.created_at,
        screen: "banks",
      });
    }
  }

  const lowStockCount = Number(inventory?.summary?.low_stock_count || 0);
  const criticalCount = Number(inventory?.summary?.critical_count || 0);
  if (lowStockCount > 0 || criticalCount > 0) {
    alerts.push({
      id: "inventory-low-stock",
      title: "Inventory needs attention",
      message: `${criticalCount} critical · ${lowStockCount} low-stock item${lowStockCount === 1 ? "" : "s"}`,
      tone: criticalCount > 0 ? "danger" : "warn",
      icon: "cube-outline",
      screen: "inventory",
    });
  }

  return alerts.sort((a, b) => {
    const aTime = a.created_at ? Date.parse(a.created_at) : Number.NEGATIVE_INFINITY;
    const bTime = b.created_at ? Date.parse(b.created_at) : Number.NEGATIVE_INFINITY;
    return (Number.isFinite(bTime) ? bTime : Number.NEGATIVE_INFINITY) -
      (Number.isFinite(aTime) ? aTime : Number.NEGATIVE_INFINITY);
  });
}
