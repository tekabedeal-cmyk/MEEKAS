export type ScreenKey =
  | "home"
  | "orders"
  | "banks"
  | "kds"
  | "more"
  | "waiters"
  | "cancellations"
  | "sessions"
  | "finances"
  | "foodBeverage"
  | "salesDetails"
  | "hr"
  | "alerts"
  | "messages"
  | "inventory";

export type ReportPeriod = "daily" | "weekly" | "monthly";

export interface OrderItem {
  line_id?: string;
  product_id?: string;
  name: string;
  category?: string;
  category_label?: string;
  display_category?: string;
  kds_item_index?: number;
  price: number;
  qty: number;
  discount?: number;
  status?: string;
  is_cancelled?: boolean;
}

export interface ErpOrder {
  id: number | string;
  order_ref?: string;
  session_ticket_number?: number | string;
  session_id?: string;
  table_number?: string;
  table_name?: string;
  waiter_name?: string;
  customer_name?: string;
  fulfillment_type?: string;
  kitchen_station?: string;
  status: string;
  notes?: string;
  items: OrderItem[];
  total?: number;
  paid_total?: number;
  balance_due?: number;
  order_discount?: number;
  service_charge_rate?: number;
  created_at?: string;
  updated_at?: string;
}

export interface PosSession {
  id: string;
  display_name?: string;
  register_name?: string;
  opened_by?: string;
  opening_balance?: number;
  counted_cash?: number;
  expected_cash?: number;
  discrepancy?: number;
  status: string;
  opened_at?: string;
  closed_at?: string;
}

export interface ReportSummary {
  revenue?: number;
  total_tickets?: number;
  average_ticket?: number;
  open_tickets?: number;
  completed_tickets?: number;
  voided_total?: number;
  voided_tickets?: number;
}

export interface WaiterTotal {
  name: string;
  orders: number;
  revenue: number;
  tips?: number;
}

export interface TopItem {
  name: string;
  qty: number;
  revenue: number;
}

export interface PosReport {
  summary?: ReportSummary;
  top_items?: TopItem[];
  waiter_totals?: WaiterTotal[];
  payment_totals?: Record<string, number>;
  payment_method_totals?: Record<string, number>;
  unpaid_total?: number;
  orders?: ErpOrder[];
  recent_orders?: ErpOrder[];
}

export interface SessionReport {
  session: PosSession;
  orders: ErpOrder[];
  summary: ReportSummary;
  cash_control: {
    opening_cash: number;
    cash_sales: number;
    cash_movements: number;
    expected_cash: number;
    counted_cash: number;
    discrepancy: number;
  };
  payment_totals: Record<string, number>;
  payment_method_totals: Record<string, number>;
  top_items: TopItem[];
  waiter_totals: WaiterTotal[];
  status_counts?: Record<string, number>;
  category_totals?: Array<{ category: string; revenue: number }>;
  creator_totals?: Array<{ user_id?: string; employee_id?: string; role?: string; orders: number; revenue: number }>;
  payment_processor_totals?: Array<{ name?: string; amount?: number; payments?: number }>;
  cash_movements?: Array<{ id?: number | string; amount: number; reason?: string; note?: string; created_at?: string; type?: string }>;
}

export interface BankTransaction {
  id: number;
  payment_event_id?: string;
  order_id?: number | string;
  order_ref?: string;
  order_ticket?: string;
  session_id?: string;
  method: string;
  amount: number;
  received_amount?: number;
  tip_amount?: number;
  reference?: string;
  status?: string;
  verification_status?: string;
  bank_verification_status?: string;
  bank_reconciliation_status?: string;
  metadata?: Record<string, unknown>;
  verification_note?: string;
  table_number?: string;
  table_name?: string;
  waiter_name?: string;
  created_at?: string;
}

export interface GroupedBankEvent {
  payment_event_id: string;
  payment_ids: number[];
  ticket_numbers: string[];
  method: string;
  /** Sale/bill amount recorded for the payment event. */
  amount: number;
  /** Exact amount entered as received at the POS. Falls back to amount if absent. */
  received_amount: number;
  tip_amount: number;
  reconciliation_status: "received" | "not_received" | "pending";
  table_label: string;
  waiter_name: string;
  created_at: string;
}

export interface CancellationRequest {
  id: string;
  order_id: number | string;
  line_id?: string;
  session_id?: string;
  ticket_number?: number | string;
  table_number?: string;
  table_name?: string;
  waiter_name?: string;
  item?: Pick<OrderItem, "line_id" | "name" | "qty" | "price" | "category_label" | "is_cancelled">;
  order?: ErpOrder;
  reason?: string;
  requested_by?: string;
  requested_by_name?: string;
  requested_at?: string;
  status: string;
  note?: string;
  decision_note?: string;
  decided_by?: string;
  decided_at?: string;
  created_at?: string;
}

export interface NotificationItem {
  id: number | string;
  title?: string;
  message?: string;
  level?: string;
  severity?: string;
  is_read?: boolean;
  created_at?: string;
}

export interface MessageParticipant {
  user_id: string;
  display_name: string;
  employee_id?: string;
}

export interface MessageRecord {
  id: string;
  conversation_id: string;
  sender_user_id: string;
  body: string;
  created_at: string;
}

export interface MessageConversation {
  id: string;
  current_user_id?: string;
  type: "direct";
  display_name: string;
  participants: MessageParticipant[];
  last_message?: MessageRecord | null;
  unread_count: number;
  updated_at: string;
}

export interface MessageRecipient {
  id: string;
  display_name: string;
  employee_id?: string;
  roles?: string[];
}

export interface AttendanceRecord {
  employee_id: string;
  employee_name?: string;
  attendance_date?: string;
  clock_in_at?: string;
  status?: string;
  days_present?: number;
  late_minutes?: number;
}

export interface EmployeeRecord {
  id: string;
  employee_id?: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  position?: string;
  department_name?: string;
  department?: string;
  is_active?: boolean;
}

export interface AdminSnapshot {
  report: PosReport;
  waiterReport: PosReport;
  session: PosSession | null;
  sessionReport: SessionReport | null;
  sessions: PosSession[];
  notifications: NotificationItem[];
  conversations: MessageConversation[];
  cancellations: CancellationRequest[];
  transactions: BankTransaction[];
  kitchenOrders: ErpOrder[];
  inventory: InventoryReport | null;
  syncWarnings?: string[];
}

export interface InventoryReport {
  summary?: { sku_count?: number; stock_value?: number; low_stock_count?: number; critical_count?: number; recipe_coverage?: number };
  low_stock?: Array<{ id?: string; name?: string; item_name?: string; quantity?: number; current_stock?: number; unit?: string; status?: string }>;
  requisitions?: Array<{ id: string; department: string; requested_by: string; note?: string; status: string; created_at: string; lines: Array<{ item_id: string; item_name?: string; quantity: number; unit?: string }> }>;
}
