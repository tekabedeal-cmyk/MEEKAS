import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import {
  ALLOWED_PAYMENT_METHODS,
  DEFAULT_DATA_SCOPES,
  DEFAULT_DEPARTMENTS,
  DEFAULT_DOCUMENTS,
  DEFAULT_EMPLOYEES,
  DEFAULT_INVENTORY_ITEMS,
  DEFAULT_RECIPE_INGREDIENTS,
  DEFAULT_SECURITY_ROLES,
  DEFAULT_SETTINGS,
  DEFAULT_SKILLS,
  DEFAULT_STOCK_LOCATIONS,
  KITCHEN_STATIONS,
  PAYMENT_METHOD_ALIASES,
  TABLE_STATUSES,
  buildDefaultProducts,
  buildDefaultTables,
} from "./src/seedData.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_PATH = path.join(__dirname, "frontend");
const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";
const AUTH_SECRET = process.env.GEZI_AUTH_SECRET || "gezi-dev-auth-secret-change-me";
const parsedMasterPins = (process.env.GEZI_MASTER_PINS || "")
  .split(",")
  .map((p) => p.trim())
  .filter((p) => /^\d{4}$/.test(p));
const MASTER_PINS = parsedMasterPins.length > 0 ? parsedMasterPins : ["1142", "3900"];
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const SALE_ORDER_STATUSES = new Set(["queued", "preparing", "ready", "completed"]);

const ALLOWED_ORIGINS = (process.env.GEZI_CORS_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// In-memory multi-tenant data store (resets on container restart)
// ---------------------------------------------------------------------------
const tenants = new Map();

function nowIso() {
  return new Date().toISOString();
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || crypto.randomBytes(3).toString("hex");
}

function round2(n) {
  const num = Number(n || 0);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function canonicalPaymentMethod(method) {
  const val = String(method || "").trim();
  return PAYMENT_METHOD_ALIASES[val.toLowerCase()] || val;
}

function normalizePosPaymentGroup(method) {
  const m = canonicalPaymentMethod(method).toLowerCase();
  if (m === "cash") return "Cash";
  if (["cbe", "cbe birr", "abyssinia bank", "other bank", "telebirr"].includes(m)) return "Bank / Transfer";
  if (["card", "yagout"].includes(m)) return "Card";
  return method || "Unrecorded";
}

function hashPin(pin) {
  return crypto.createHmac("sha256", AUTH_SECRET).update(String(pin)).digest("hex");
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function createTenantStore(tenantId) {
  const ts = nowIso();
  const products = buildDefaultProducts();
  const tables = buildDefaultTables();
  const inventoryItems = DEFAULT_INVENTORY_ITEMS.map((item) => ({
    ...structuredClone(item),
    stock_value: round2(item.quantity_on_hand * item.unit_cost),
    status: item.quantity_on_hand <= item.reorder_point * 0.5 ? "critical" : item.quantity_on_hand <= item.reorder_point ? "low" : "healthy",
    created_at: ts,
    updated_at: ts,
  }));
  const roles = DEFAULT_SECURITY_ROLES.map((r) => ({ ...structuredClone(r), created_at: ts, updated_at: ts }));
  const permSet = new Set();
  for (const r of roles) for (const p of r.permissions) permSet.add(p);
  const permissions = [...permSet].map((code) => ({
    id: `perm-${slugify(code === "*" ? "all" : code)}`,
    code,
    name: code === "*" ? "All Permissions" : code.replace(/\./g, " "),
    module: code === "*" ? "system" : code.split(".")[0],
  }));

  const users = [
    {
      id: "admin",
      username: "admin",
      email: "admin@meekas.local",
      employee_id: "selam-tadesse",
      employee_name: "Selam Tadesse",
      roles: ["SYSTEM_ADMIN"],
      permissions: ["*"],
      scopes: ["ALL"],
      pin: MASTER_PINS[0] || "1142",
      pin_hash: hashPin(MASTER_PINS[0] || "1142"),
      is_active: true,
      attendance_active: true,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: "kitchen",
      username: "kitchen",
      email: "kitchen@meekas.local",
      employee_id: "dawit-mekonnen",
      employee_name: "Dawit Mekonnen",
      roles: ["KITCHEN"],
      permissions: ["kds.view", "kds.update"],
      scopes: ["BRANCH"],
      pin: "2222",
      pin_hash: hashPin("2222"),
      is_active: true,
      attendance_active: true,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: "cashier",
      username: "cashier",
      email: "cashier@meekas.local",
      employee_id: "hana-bekele",
      employee_name: "Hana Bekele",
      roles: ["CASHIER"],
      permissions: ["pos.cashier", "table.view", "order.create", "payment.create"],
      scopes: ["BRANCH"],
      pin: "3333",
      pin_hash: hashPin("3333"),
      is_active: true,
      attendance_active: true,
      created_at: ts,
      updated_at: ts,
    },
  ];

  const recipes = new Map();
  for (const [productId, lines] of Object.entries(DEFAULT_RECIPE_INGREDIENTS)) {
    recipes.set(productId, structuredClone(lines));
  }

  return {
    tenantId,
    nextOrderId: 1,
    nextPaymentId: 1,
    nextMovementId: 1,
    nextNotificationId: 1,
    nextCancellationId: 1,
    nextSessionSeq: 1,
    nextOrderRef: 1001,
    settings: structuredClone(DEFAULT_SETTINGS),
    products,
    tables,
    orders: [],
    payments: [],
    sessions: [],
    cashMovements: [],
    syncEvents: [],
    inventoryItems,
    inventoryMovements: [],
    recipes,
    stockLocations: DEFAULT_STOCK_LOCATIONS.map((l) => ({ ...l })),
    stockReservations: [],
    departments: DEFAULT_DEPARTMENTS.map((d) => ({ ...d })),
    employees: DEFAULT_EMPLOYEES.map((e) => ({ ...structuredClone(e), created_at: ts, updated_at: ts })),
    skills: DEFAULT_SKILLS.map((s) => ({ ...structuredClone(s), created_at: ts })),
    documents: DEFAULT_DOCUMENTS.map((d) => ({ ...structuredClone(d), created_at: ts })),
    attendance: [],
    roles,
    permissions,
    users,
    reservations: [],
    notifications: [],
    cancellationRequests: [],
    printers: [
      { id: "printer-main", name: "Main Kitchen Printer", station: "Main Kitchen", categories: ["breakfast", "soups", "pasta-rice", "fish", "european-dishes", "pizza", "burger", "chicken"], is_active: true, created_at: ts },
      { id: "printer-bar", name: "Bar & Coffee Printer", station: "Bar", categories: ["juices-shakes", "cold-drinks", "hot-drinks", "cakes", "soft-drinks"], is_active: true, created_at: ts },
    ],
    printJobs: [],
    erpRecords: new Map(),
    auditLogs: [],
  };
}

function getTenant(tenantId = "tenant_001") {
  const key = tenantId || "tenant_001";
  if (!tenants.has(key)) tenants.set(key, createTenantStore(key));
  return tenants.get(key);
}

// Pre-seed default tenant
getTenant("tenant_001");

// ---------------------------------------------------------------------------
// Token auth helpers
// ---------------------------------------------------------------------------
function base64urlEncode(input) {
  return Buffer.from(input).toString("base64url");
}

function base64urlDecode(input) {
  return Buffer.from(input, "base64url").toString("utf-8");
}

function createAccessToken(tenantId, userId) {
  const header = base64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64urlEncode(
    JSON.stringify({
      tenant_id: tenantId,
      user_id: userId,
      exp: Date.now() + TOKEN_TTL_MS,
    })
  );
  const signature = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function decodeAccessToken(token) {
  if (!token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expected = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  if (!safeEqual(signature, expected)) return null;
  try {
    const parsed = JSON.parse(base64urlDecode(payload));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeUser(user) {
  if (!user) return null;
  const { pin, pin_hash, ...safe } = user;
  return { ...safe };
}

function extractBearer(req) {
  const header = String(req.headers.authorization || "");
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return "";
}

function getAuthenticatedUser(tenantId, token) {
  const payload = decodeAccessToken(token);
  if (!payload || payload.tenant_id !== tenantId) return null;
  const store = getTenant(tenantId);
  const user = store.users.find((u) => u.id === payload.user_id && u.is_active);
  return user ? sanitizeUser(user) : null;
}

// ---------------------------------------------------------------------------
// Order / report calculation helpers
// ---------------------------------------------------------------------------
function calculateOrderTotal(order) {
  let total = (order.items || []).reduce((sum, item) => {
    if (item.is_cancelled) return sum;
    const price = Number(item.price || 0);
    const qty = Number(item.qty || 0);
    const disc = Number(item.discount || 0);
    return sum + price * qty * (1 - disc / 100);
  }, 0);
  const orderDisc = Number(order.order_discount || 0);
  const serviceCharge = Number(order.service_charge_rate || 0);
  if (orderDisc) total *= 1 - orderDisc / 100;
  if (serviceCharge) total *= 1 + serviceCharge / 100;
  return round2(total);
}

function getTableName(store, tableId) {
  if (!tableId || tableId === "Walk-in" || String(tableId) === "99") return "Walk-in Customer";
  const found = store.tables.find((t) => t.id === tableId || t.name === tableId);
  return found ? found.name : String(tableId);
}

function formatKitchenOrder(store, order) {
  return {
    id: order.id,
    order_ref: order.order_ref,
    table_number: order.table_number,
    table_name: getTableName(store, order.table_number),
    waiter_name: order.waiter_name || "Unassigned",
    customer_name: order.customer_name || "",
    fulfillment_type: order.fulfillment_type || "dine_in",
    kitchen_station: order.kitchen_station || "Main Kitchen",
    status: order.status,
    notes: order.notes || "",
    items: (order.items || []).map((item, idx) => ({
      ...item,
      line_id: item.line_id || `${order.id}-${idx + 1}`,
      status: item.status || "queued",
    })),
    total: calculateOrderTotal(order),
    session_id: order.session_id || "",
    created_at: order.created_at,
    updated_at: order.updated_at,
  };
}

function syncTableStatus(store, tableId) {
  if (!tableId || tableId === "Walk-in") return;
  const table = store.tables.find((t) => t.id === tableId || t.name === tableId);
  if (!table) return;
  const openOrders = store.orders.filter(
    (o) =>
      (o.table_number === table.id || o.table_number === table.name) &&
      ["draft", "queued", "preparing", "ready"].includes(o.status)
  );
  if (openOrders.length > 0) {
    table.status = "occupied";
    table.current_order_id = openOrders[openOrders.length - 1].id;
  } else {
    table.status = "available";
    table.current_order_id = null;
    table.guest_count = 0;
  }
  table.updated_at = nowIso();
}

function getActiveSession(store) {
  return store.sessions.find((s) => s.status === "active") || null;
}

function getPosSessionDisplayName(store, session) {
  if (!session) return "";
  const chronological = [...store.sessions].sort((a, b) => {
    const aTime = Date.parse(a.opened_at || "");
    const bTime = Date.parse(b.opened_at || "");
    const aValid = Number.isFinite(aTime);
    const bValid = Number.isFinite(bTime);
    if (aValid && bValid && aTime !== bTime) return aTime - bTime;
    if (aValid !== bValid) return aValid ? 1 : -1;
    return 0;
  });
  const sequence = chronological.findIndex((item) => String(item.id) === String(session.id)) + 1;
  return `M-POS ${String(Math.max(1, sequence)).padStart(5, "0")}`;
}

function withPosSessionDisplayName(store, session) {
  return session ? { ...session, display_name: getPosSessionDisplayName(store, session) } : null;
}

function getPaymentsForOrder(store, orderId) {
  return store.payments.filter((p) => Number(p.order_id) === Number(orderId));
}

function buildOrderWithPayments(store, order) {
  const payments = getPaymentsForOrder(store, order.id);
  const paidTotal = round2(
    payments
      .filter((p) => ["authorized", "captured"].includes(p.status))
      .reduce((sum, p) => sum + Number(p.amount || 0), 0)
  );
  const total = calculateOrderTotal(order);
  return {
    ...order,
    table_name: getTableName(store, order.table_number),
    total,
    paid_total: paidTotal,
    balance_due: round2(Math.max(0, total - paidTotal)),
    payments,
  };
}

function buildSessionReport(store, sessionId) {
  const session = store.sessions.find((s) => s.id === sessionId);
  if (!session) return null;
  const orders = store.orders.filter((o) => o.session_id === sessionId);
  const movements = store.cashMovements.filter((m) => m.session_id === sessionId);
  const saleOrders = orders.filter((o) => SALE_ORDER_STATUSES.has(o.status));
  const voidOrders = orders.filter((o) => o.status === "cancelled" || o.status === "voided");

  const statusCounts = { draft: 0, queued: 0, preparing: 0, ready: 0, completed: 0, cancelled: 0, archived: 0 };
  const paymentTotals = {};
  const paymentMethodTotals = {};
  const itemTotals = new Map();
  const categoryTotals = new Map();
  const waiterTotals = new Map();
  const creatorTotals = new Map();
  const processorTotals = new Map();

  for (const o of orders) {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
  }

  let cashSales = 0;
  for (const o of saleOrders) {
    const oTotal = calculateOrderTotal(o);
    const oPayments = getPaymentsForOrder(store, o.id).filter((p) => ["authorized", "captured"].includes(p.status));
    for (const p of oPayments) {
      const amt = Number(p.amount || 0);
      const group = normalizePosPaymentGroup(p.method);
      paymentTotals[group] = round2((paymentTotals[group] || 0) + amt);
      const method = canonicalPaymentMethod(p.method) || "Unrecorded";
      paymentMethodTotals[method] = round2((paymentMethodTotals[method] || 0) + amt);
      if (method === "Cash") cashSales = round2(cashSales + amt);
      const procKey = p.collected_by_user_id || "admin";
      if (!processorTotals.has(procKey)) {
        processorTotals.set(procKey, { user_id: procKey, name: p.collected_by_name || procKey, amount: 0, payments: 0 });
      }
      const proc = processorTotals.get(procKey);
      proc.amount = round2(proc.amount + amt);
      proc.payments += 1;
    }

    for (const item of o.items || []) {
      if (item.is_cancelled) continue;
      const qty = Number(item.qty || 0);
      const lineTotal = Number(item.price || 0) * qty * (1 - Number(item.discount || 0) / 100);
      const prev = itemTotals.get(item.name) || { name: item.name, qty: 0, revenue: 0 };
      prev.qty = round2(prev.qty + qty);
      prev.revenue = round2(prev.revenue + lineTotal);
      itemTotals.set(item.name, prev);
      const cat = item.category_label || item.category || "Menu";
      categoryTotals.set(cat, round2((categoryTotals.get(cat) || 0) + lineTotal));
    }

    const waiter = o.waiter_name || "Unassigned";
    const w = waiterTotals.get(waiter) || { name: waiter, orders: 0, revenue: 0, tips: 0 };
    w.orders += 1;
    w.revenue = round2(w.revenue + oTotal);
    w.tips = round2(w.tips + oPayments.reduce((s, p) => s + Number(p.metadata?.tip_amount || 0), 0));
    waiterTotals.set(waiter, w);

    const creator = o.created_by_user_id || "Unattributed";
    const c = creatorTotals.get(creator) || { user_id: creator, employee_id: o.created_by_employee_id || "", role: o.created_by_role || "", orders: 0, revenue: 0 };
    c.orders += 1;
    c.revenue = round2(c.revenue + oTotal);
    creatorTotals.set(creator, c);
  }

  const cashMovementsTotal = round2(movements.reduce((s, m) => s + Number(m.amount || 0), 0));
  const openingCash = round2(session.opening_balance);
  const expectedCash = round2(openingCash + cashSales + cashMovementsTotal);
  const countedCash = round2(session.counted_cash || 0);
  const discrepancy = session.status === "closed" ? round2(countedCash - expectedCash) : 0;
  const revenue = round2(saleOrders.reduce((s, o) => s + calculateOrderTotal(o), 0));
  const ticketCount = saleOrders.length;

  return {
    session: withPosSessionDisplayName(store, session),
    orders: orders.map((o) => buildOrderWithPayments(store, o)),
    cash_movements: movements,
    summary: {
      revenue,
      total_tickets: ticketCount,
      average_ticket: ticketCount ? round2(revenue / ticketCount) : 0,
      voided_total: round2(voidOrders.reduce((s, o) => s + calculateOrderTotal(o), 0)),
      voided_tickets: voidOrders.length,
    },
    cash_control: {
      opening_cash: openingCash,
      cash_sales: cashSales,
      cash_movements: cashMovementsTotal,
      expected_cash: expectedCash,
      counted_cash: countedCash,
      discrepancy,
    },
    payment_totals: paymentTotals,
    payment_method_totals: paymentMethodTotals,
    status_counts: statusCounts,
    top_items: [...itemTotals.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 12),
    category_totals: [...categoryTotals.entries()].map(([category, rev]) => ({ category, revenue: rev })).sort((a, b) => a.category.localeCompare(b.category)),
    waiter_totals: [...waiterTotals.values()].sort((a, b) => b.revenue - a.revenue),
    creator_totals: [...creatorTotals.values()].sort((a, b) => b.revenue - a.revenue),
    payment_processor_totals: [...processorTotals.values()].sort((a, b) => b.amount - a.amount),
  };
}

function buildPosReport(store, { businessDate = "", period = "", fromDate = "", toDate = "", includeOrders = true } = {}) {
  let orders = [...store.orders];
  if (fromDate || toDate) {
    const start = fromDate || toDate;
    const end = toDate || fromDate;
    orders = orders.filter((o) => {
      const day = String(o.created_at || "").slice(0, 10);
      return day >= start && day <= end;
    });
  } else if (period === "daily" || (businessDate && businessDate !== "all")) {
    const target = !businessDate || businessDate === "today" ? nowIso().slice(0, 10) : businessDate;
    orders = orders.filter((o) => String(o.created_at || "").slice(0, 10) === target);
  } else if (period === "weekly") {
    const cutoff = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    orders = orders.filter((o) => String(o.created_at || "").slice(0, 10) >= cutoff);
  } else if (period === "monthly") {
    const monthPrefix = nowIso().slice(0, 7);
    orders = orders.filter((o) => String(o.created_at || "").slice(0, 7) === monthPrefix);
  }

  const saleOrders = orders.filter((o) => SALE_ORDER_STATUSES.has(o.status));
  const openOrders = orders.filter((o) => o.status !== "archived" && o.status !== "cancelled");
  const completedOrders = saleOrders.filter((o) => o.status === "completed");
  const revenue = round2(saleOrders.reduce((s, o) => s + calculateOrderTotal(o), 0));
  const statusCounts = { draft: 0, queued: 0, preparing: 0, ready: 0, completed: 0, cancelled: 0, archived: 0 };
  const itemTotals = new Map();
  const hourlySales = new Map();
  const creatorTotals = new Map();
  const waiterTotals = new Map();
  const paymentTotals = {};
  const paymentMethodTotals = {};
  let unpaidTotal = 0;

  for (const o of orders) {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
  }

  for (const o of saleOrders) {
    const oTotal = calculateOrderTotal(o);
    const oPayments = getPaymentsForOrder(store, o.id).filter((p) => ["authorized", "captured"].includes(p.status));
    const paid = oPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
    unpaidTotal = round2(unpaidTotal + Math.max(0, oTotal - paid));
    for (const p of oPayments) {
      const amt = Number(p.amount || 0);
      const group = normalizePosPaymentGroup(p.method);
      paymentTotals[group] = round2((paymentTotals[group] || 0) + amt);
      const method = canonicalPaymentMethod(p.method) || "Unrecorded";
      paymentMethodTotals[method] = round2((paymentMethodTotals[method] || 0) + amt);
    }
    for (const item of o.items || []) {
      if (item.is_cancelled) continue;
      const qty = Number(item.qty || 0);
      const lineTotal = Number(item.price || 0) * qty * (1 - Number(item.discount || 0) / 100);
      const prev = itemTotals.get(item.name) || { name: item.name, qty: 0, revenue: 0 };
      prev.qty = round2(prev.qty + qty);
      prev.revenue = round2(prev.revenue + lineTotal);
      itemTotals.set(item.name, prev);
    }
    const hourKey = `${String(o.created_at || nowIso()).slice(11, 13)}:00`;
    const h = hourlySales.get(hourKey) || { hour: hourKey, orders: 0, revenue: 0 };
    h.orders += 1;
    h.revenue = round2(h.revenue + oTotal);
    hourlySales.set(hourKey, h);

    const creator = o.created_by_user_id || "Unattributed";
    const c = creatorTotals.get(creator) || { user_id: creator, employee_id: o.created_by_employee_id || "", role: o.created_by_role || "", orders: 0, revenue: 0 };
    c.orders += 1;
    c.revenue = round2(c.revenue + oTotal);
    creatorTotals.set(creator, c);

    const waiter = o.waiter_name || "Unassigned";
    const w = waiterTotals.get(waiter) || { name: waiter, orders: 0, revenue: 0, tips: 0 };
    w.orders += 1;
    w.revenue = round2(w.revenue + oTotal);
    w.tips = round2(w.tips + oPayments.reduce((s, p) => s + Number(p.metadata?.tip_amount || 0), 0));
    waiterTotals.set(waiter, w);
  }

  const enrichedOrders = orders
    .map((o) => buildOrderWithPayments(store, o))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id);

  const report = {
    summary: {
      revenue,
      total_tickets: saleOrders.length,
      average_ticket: saleOrders.length ? round2(revenue / saleOrders.length) : 0,
      open_tickets: openOrders.length,
      completed_tickets: completedOrders.length,
    },
    status_counts: statusCounts,
    top_items: [...itemTotals.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8),
    hourly_sales: [...hourlySales.values()].sort((a, b) => a.hour.localeCompare(b.hour)),
    recent_orders: enrichedOrders.slice(0, 10),
    business_date: businessDate || "all",
    business_period: period || (fromDate || toDate ? "range" : businessDate ? "daily" : "all"),
    payment_totals: paymentTotals,
    payment_method_totals: paymentMethodTotals,
    unpaid_total: unpaidTotal,
    creator_totals: [...creatorTotals.values()].sort((a, b) => b.revenue - a.revenue),
    waiter_totals: [...waiterTotals.values()].sort((a, b) => b.revenue - a.revenue),
  };
  if (includeOrders) report.orders = enrichedOrders;
  return report;
}

function buildInventoryReport(store) {
  const active = store.inventoryItems.filter((i) => i.is_active);
  const low = active.filter((i) => i.status === "low" || i.status === "critical");
  const critical = active.filter((i) => i.status === "critical");
  const recipes = store.products.map((product) => {
    const lines = store.recipes.get(product.id) || [];
    const cost = round2(
      lines.reduce((s, line) => {
        const inv = store.inventoryItems.find((i) => i.id === line.inventory_item_id);
        return s + (inv ? inv.unit_cost * Number(line.quantity || 0) : 0);
      }, 0)
    );
    return {
      product_id: product.id,
      product_name: product.name,
      ingredients: lines.length,
      recipe_cost: cost,
      margin: round2(Number(product.price || 0) - cost),
      has_recipe: lines.length > 0,
    };
  });
  const withRecipes = recipes.filter((r) => r.has_recipe).length;
  return {
    summary: {
      sku_count: active.length,
      stock_value: round2(active.reduce((s, i) => s + Number(i.stock_value || 0), 0)),
      low_stock_count: low.length,
      critical_count: critical.length,
      recipe_coverage: recipes.length ? round2((100 * withRecipes) / recipes.length) : 0,
      average_recipe_cost: recipes.length ? round2(recipes.reduce((s, r) => s + r.recipe_cost, 0) / recipes.length) : 0,
    },
    items: store.inventoryItems,
    low_stock: low,
    recipes,
    movements: store.inventoryMovements.slice(-20).reverse(),
  };
}

// ---------------------------------------------------------------------------
// WebSocket hubs
// ---------------------------------------------------------------------------
const kdsSockets = new Map();
const posSockets = new Map();

function addSocket(map, tenantId, ws) {
  if (!map.has(tenantId)) map.set(tenantId, new Set());
  map.get(tenantId).add(ws);
}

function removeSocket(map, tenantId, ws) {
  map.get(tenantId)?.delete(ws);
}

function broadcast(map, tenantId, payload) {
  const message = JSON.stringify(payload);
  for (const ws of map.get(tenantId) || []) {
    if (ws.readyState === 1) {
      try {
        ws.send(message);
      } catch {
        // Ignore broken client sockets
      }
    }
  }
}

function broadcastOrderEvent(tenantId, payload) {
  broadcast(kdsSockets, tenantId, payload);
  broadcast(posSockets, tenantId, payload);
}

// ---------------------------------------------------------------------------
// Express App setup
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);

// Extract tenant from /api/* paths and validate token (except /api/auth/*)
app.use("/api", (req, res, next) => {
  if (req.method === "OPTIONS" || req.path.startsWith("/auth/")) return next();
  const parts = req.path.split("/").filter(Boolean);
  const tenantId = parts.find((p) => p.startsWith("tenant_")) || "tenant_001";
  const token = extractBearer(req);
  const user = getAuthenticatedUser(tenantId, token);
  if (!user) {
    return res.status(401).json({ detail: "Authentication required" });
  }
  req.authUser = user;
  req.tenantId = tenantId;
  next();
});

// ---------------------------------------------------------------------------
// Auth routes
// ---------------------------------------------------------------------------
function handlePinLogin(tenantId, pin) {
  const cleanPin = String(pin || "").trim();
  if (!/^\d{4}$/.test(cleanPin)) {
    return { status: 422, body: { detail: "PIN must be 4 digits" } };
  }
  const store = getTenant(tenantId);
  let user = null;
  if (MASTER_PINS.some((mp) => safeEqual(cleanPin, mp))) {
    user = store.users.find((u) => u.id === "admin" && u.is_active);
  } else {
    const hashed = hashPin(cleanPin);
    user = store.users.find((u) => u.is_active && safeEqual(u.pin_hash || "", hashed));
  }
  if (!user) {
    return { status: 401, body: { detail: "Invalid PIN" } };
  }
  const ts = nowIso();
  const today = ts.slice(0, 10);
  if (user.employee_id) {
    const existing = store.attendance.find((a) => a.employee_id === user.employee_id && a.attendance_date === today);
    if (!existing) {
      store.attendance.push({
        employee_id: user.employee_id,
        employee_name: user.employee_name || user.username,
        attendance_date: today,
        clock_in_at: ts,
        status: "Present",
        days_present: 1,
        late_minutes: 0,
      });
    }
    user.attendance_active = true;
    user.clock_in_at = existing ? existing.clock_in_at : ts;
  }
  const token = createAccessToken(tenantId, user.id);
  store.auditLogs.push({ id: `log-${Date.now()}`, user_id: user.id, action: "PIN Login", resource: "auth", created_at: ts });
  return { status: 200, body: { access_token: token, token_type: "bearer", user: sanitizeUser(user) } };
}

app.post("/auth/pin-login", (req, res) => {
  const result = handlePinLogin("tenant_001", req.body?.pin);
  res.status(result.status).json(result.body);
});
app.post("/api/auth/:tenantId/pin-login", (req, res) => {
  const result = handlePinLogin(req.params.tenantId, req.body?.pin);
  res.status(result.status).json(result.body);
});
app.post("/auth/logout", (_req, res) => res.json({ status: "ok" }));
app.post("/api/auth/:tenantId/logout", (_req, res) => res.json({ status: "ok" }));
app.get("/auth/me", (req, res) => {
  const user = getAuthenticatedUser("tenant_001", extractBearer(req));
  if (!user) return res.status(401).json({ detail: "Invalid or expired token" });
  res.json({ user });
});
app.get("/api/auth/:tenantId/me", (req, res) => {
  const user = getAuthenticatedUser(req.params.tenantId, extractBearer(req));
  if (!user) return res.status(401).json({ detail: "Invalid or expired token" });
  res.json({ user });
});

// ---------------------------------------------------------------------------
// Public routes (no auth required)
// ---------------------------------------------------------------------------
app.get("/public/settings/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({
    settings: {
      restaurant_name: store.settings.restaurant_name,
      currency: store.settings.currency,
      receipt_footer: store.settings.receipt_footer,
    },
  });
});

app.get("/public/menu/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 500)));
  const products = store.products
    .filter((p) => p.is_active && !["extra", "extras", "management"].includes(p.category.toLowerCase()))
    .slice(0, limit)
    .map((p) => ({
      id: p.id,
      category: p.category,
      category_label: p.category_label,
      name: p.name,
      description: p.description,
      price: p.price,
      image_url: p.image_url,
      sort_order: p.sort_order,
    }));
  const catMap = new Map();
  for (const p of products) {
    const entry = catMap.get(p.category) || { id: p.category, label: p.category_label, count: 0 };
    entry.count += 1;
    catMap.set(p.category, entry);
  }
  res.json({ categories: [...catMap.values()], products });
});

app.get("/public/order-context/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const active = getActiveSession(store);
  res.json({
    ordering_available: Boolean(active),
    service: "table_service",
    message: active ? "Order at your table" : "Self-ordering is temporarily unavailable. Please ask a member of staff.",
  });
});

app.get("/public/tables/:tenantId/:tableId/qr.svg", async (req, res) => {
  const store = getTenant(req.params.tenantId);
  const table = store.tables.find((t) => t.id === req.params.tableId || t.name === req.params.tableId);
  if (!table) return res.status(404).json({ detail: "Table not found" });
  const baseUrl = `${req.protocol}://${req.get("host")}`;
  const orderUrl = `${baseUrl}/order.html?table=${encodeURIComponent(table.id)}`;
  const svg = await QRCode.toString(orderUrl, { type: "svg", margin: 4, width: 256 });
  res.type("image/svg+xml").send(svg);
});

app.post("/public/orders/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const session = getActiveSession(store);
  if (!session) {
    return res.status(409).json({ detail: "Ordering is temporarily unavailable because the register is closed." });
  }
  const itemsInput = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!itemsInput.length) return res.status(422).json({ detail: "Add at least one item to your order" });
  const items = [];
  for (const line of itemsInput) {
    const product = store.products.find((p) => p.id === line.product_id && p.is_active);
    if (!product) continue;
    const qty = Math.max(1, Number(line.qty || 1));
    items.push({
      line_id: `${store.nextOrderId}-${items.length + 1}`,
      product_id: product.id,
      name: product.name,
      category: product.category,
      category_label: product.category_label,
      price: product.price,
      qty,
      discount: 0,
      status: "queued",
      is_cancelled: false,
    });
  }
  if (!items.length) return res.status(422).json({ detail: "No valid menu items found" });
  const ts = nowIso();
  const order = {
    id: store.nextOrderId++,
    order_ref: String(store.nextOrderRef++),
    session_id: session.id,
    table_number: String(req.body?.table_number || "Walk-in"),
    fulfillment_type: req.body?.fulfillment_type || "dine_in",
    waiter_name: "Self Order",
    customer_name: "",
    notes: String(req.body?.notes || ""),
    status: "queued",
    kitchen_station: "Main Kitchen",
    order_discount: 0,
    service_charge_rate: Number(store.settings.service_charge || 0),
    items,
    created_by_user_id: "guest",
    created_at: ts,
    updated_at: ts,
  };
  store.orders.push(order);
  syncTableStatus(store, order.table_number);
  broadcastOrderEvent(req.params.tenantId, { type: "order_created", order: formatKitchenOrder(store, order) });
  res.status(201).json({ order: buildOrderWithPayments(store, order) });
});

// ---------------------------------------------------------------------------
// Security / Users / Roles / Permissions
// ---------------------------------------------------------------------------
app.get("/api/security/:tenantId/dashboard", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({
    users: store.users.map(sanitizeUser),
    roles: store.roles,
    permissions: store.permissions,
    data_scopes: DEFAULT_DATA_SCOPES,
    audit_logs: store.auditLogs.slice(-50).reverse(),
  });
});

app.get("/api/users/:tenantId", (req, res) => {
  res.json({ users: getTenant(req.params.tenantId).users.map(sanitizeUser) });
});
app.post("/api/users/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const ts = nowIso();
  const pin = /^\d{4}$/.test(String(req.body?.pin || "")) ? String(req.body.pin) : String(Math.floor(1000 + Math.random() * 9000));
  const user = {
    id: slugify(req.body?.username || `user-${Date.now()}`),
    username: req.body?.username || `user-${Date.now()}`,
    email: req.body?.email || "",
    employee_id: req.body?.employee_id || "",
    roles: Array.isArray(req.body?.roles) ? req.body.roles : ["EMPLOYEE"],
    permissions: [],
    scopes: ["SELF"],
    pin,
    pin_hash: hashPin(pin),
    is_active: true,
    attendance_active: false,
    created_at: ts,
    updated_at: ts,
  };
  store.users.push(user);
  res.status(201).json({ user: sanitizeUser(user), issued_pin: pin });
});
app.get("/api/users/:tenantId/:userId", (req, res) => {
  const user = getTenant(req.params.tenantId).users.find((u) => u.id === req.params.userId);
  if (!user) return res.status(404).json({ detail: "User not found" });
  res.json({ user: sanitizeUser(user) });
});
app.patch("/api/users/:tenantId/:userId", (req, res) => {
  const user = getTenant(req.params.tenantId).users.find((u) => u.id === req.params.userId);
  if (!user) return res.status(404).json({ detail: "User not found" });
  if (req.body?.email !== undefined) user.email = req.body.email;
  if (req.body?.is_active !== undefined) user.is_active = Boolean(req.body.is_active);
  if (Array.isArray(req.body?.roles)) user.roles = req.body.roles;
  user.updated_at = nowIso();
  res.json({ user: sanitizeUser(user) });
});
app.post("/api/users/:tenantId/:userId/reset-pin", (req, res) => {
  const user = getTenant(req.params.tenantId).users.find((u) => u.id === req.params.userId);
  if (!user) return res.status(404).json({ detail: "User not found" });
  const pin = /^\d{4}$/.test(String(req.body?.pin || "")) ? String(req.body.pin) : String(Math.floor(1000 + Math.random() * 9000));
  user.pin = pin;
  user.pin_hash = hashPin(pin);
  user.updated_at = nowIso();
  res.json({ user: sanitizeUser(user), issued_pin: pin });
});
app.get("/api/users/:tenantId/:userId/pin", (req, res) => {
  const user = getTenant(req.params.tenantId).users.find((u) => u.id === req.params.userId);
  if (!user) return res.status(404).json({ detail: "User not found" });
  res.json({ pin: user.pin || "" });
});
app.post("/api/users/:tenantId/:userId/deactivate", (req, res) => {
  const user = getTenant(req.params.tenantId).users.find((u) => u.id === req.params.userId);
  if (!user) return res.status(404).json({ detail: "User not found" });
  user.is_active = false;
  user.updated_at = nowIso();
  res.json({ user: sanitizeUser(user) });
});

app.get("/api/roles/:tenantId", (req, res) => res.json({ roles: getTenant(req.params.tenantId).roles }));
app.get("/api/permissions/:tenantId", (req, res) => res.json({ permissions: getTenant(req.params.tenantId).permissions }));
app.get("/api/data-scopes/:tenantId", (_req, res) => res.json({ data_scopes: DEFAULT_DATA_SCOPES }));

// ---------------------------------------------------------------------------
// Settings & Payment Methods
// ---------------------------------------------------------------------------
app.get("/api/settings/:tenantId", (req, res) => {
  res.json({ settings: getTenant(req.params.tenantId).settings });
});
app.put("/api/settings/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  store.settings = { ...store.settings, ...req.body };
  res.json({ settings: store.settings });
});
app.get("/api/payment-methods/:tenantId", (_req, res) => {
  res.json({
    methods: ALLOWED_PAYMENT_METHODS.map((method) => ({
      id: method,
      name: method,
      adapter: `${method.replace(/\s+/g, "")}Adapter`,
      enabled: true,
    })),
  });
});

// ---------------------------------------------------------------------------
// Products & Recipes
// ---------------------------------------------------------------------------
app.get("/api/products/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const includeInactive = String(req.query.include_inactive || "").toLowerCase() === "true";
  const products = includeInactive ? store.products : store.products.filter((p) => p.is_active);
  res.json({ products });
});
app.post("/api/products/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const category = slugify(req.body?.category || "general");
  const product = {
    id: req.body?.id || `${category}-${slugify(req.body?.name)}`,
    category,
    category_label: req.body?.category_label || req.body?.category || "General",
    name: req.body?.name || "New Item",
    description: req.body?.description || "",
    price: round2(req.body?.price || 0),
    image_url: req.body?.image_url || "",
    sort_order: Number(req.body?.sort_order || (store.products.length + 1) * 10),
    is_active: req.body?.is_active !== false,
  };
  store.products.push(product);
  res.status(201).json({ product });
});
app.patch("/api/products/:tenantId/:productId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const product = store.products.find((p) => p.id === req.params.productId);
  if (!product) return res.status(404).json({ detail: "Product not found" });
  Object.assign(product, req.body);
  if (product.price !== undefined) product.price = round2(product.price);
  res.json({ product });
});
app.delete("/api/products/:tenantId/:productId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const idx = store.products.findIndex((p) => p.id === req.params.productId);
  if (idx === -1) return res.status(404).json({ detail: "Product not found" });
  store.products.splice(idx, 1);
  res.json({ status: "success", deleted_product_id: req.params.productId });
});
app.get("/api/products/:tenantId/:productId/recipe", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const lines = store.recipes.get(req.params.productId) || [];
  const recipe = lines.map((line) => {
    const inv = store.inventoryItems.find((i) => i.id === line.inventory_item_id);
    const unitCost = inv ? Number(inv.unit_cost || 0) : 0;
    const qty = Number(line.quantity || 0);
    return {
      ...line,
      name: inv?.name || line.inventory_item_id,
      unit: inv?.unit || "",
      unit_cost: unitCost,
      line_cost: round2(unitCost * qty),
    };
  });
  res.json({ product_id: req.params.productId, ingredients: recipe, recipe });
});
app.put("/api/products/:tenantId/:productId/recipe", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const lines = Array.isArray(req.body?.ingredients) ? req.body.ingredients : [];
  store.recipes.set(req.params.productId, lines);
  res.json({ product_id: req.params.productId, ingredients: lines });
});

// ---------------------------------------------------------------------------
// Tables & Reservations & Notifications
// ---------------------------------------------------------------------------
app.get("/api/tables/:tenantId", (req, res) => {
  res.json({ tables: getTenant(req.params.tenantId).tables });
});
app.put("/api/tables/:tenantId/:tableId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  let table = store.tables.find((t) => t.id === req.params.tableId || t.name === req.params.tableId);
  const ts = nowIso();
  if (!table) {
    table = {
      id: req.params.tableId,
      name: req.body?.name || req.params.tableId,
      zone: req.body?.zone || "Main Floor",
      status: TABLE_STATUSES.has(req.body?.status) ? req.body.status : "available",
      seats: Number(req.body?.seats || 4),
      guest_count: Number(req.body?.guest_count || 0),
      current_order_id: null,
      estimated_wait_minutes: Number(req.body?.estimated_wait_minutes || 0),
      metadata: req.body?.metadata || {},
      created_at: ts,
      updated_at: ts,
    };
    store.tables.push(table);
  } else {
    if (req.body?.name !== undefined) table.name = req.body.name;
    if (req.body?.zone !== undefined) table.zone = req.body.zone;
    if (TABLE_STATUSES.has(req.body?.status)) table.status = req.body.status;
    if (req.body?.seats !== undefined) table.seats = Number(req.body.seats);
    if (req.body?.guest_count !== undefined) table.guest_count = Number(req.body.guest_count);
    table.updated_at = ts;
  }
  res.json({ table });
});
app.post("/api/tables/:tenantId/:tableId/release", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const table = store.tables.find((t) => t.id === req.params.tableId || t.name === req.params.tableId);
  if (!table) return res.status(404).json({ detail: "Table not found" });
  table.status = "available";
  table.current_order_id = null;
  table.guest_count = 0;
  table.updated_at = nowIso();
  res.json({ table });
});
app.get("/api/reservations/:tenantId", (req, res) => {
  res.json({ reservations: getTenant(req.params.tenantId).reservations });
});
app.post("/api/reservations/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const reservation = { id: `res-${Date.now()}`, ...req.body, status: "confirmed", created_at: nowIso() };
  store.reservations.push(reservation);
  res.status(201).json({ reservation });
});
app.get("/api/notifications/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const unreadOnly = String(req.query.unread_only || "").toLowerCase() === "true";
  const notifications = unreadOnly ? store.notifications.filter((n) => !n.is_read) : store.notifications;
  res.json({ notifications });
});
app.post("/api/notifications/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const notification = {
    id: store.nextNotificationId++,
    title: req.body?.title || "Notification",
    message: req.body?.message || "",
    level: req.body?.level || "info",
    is_read: false,
    created_at: nowIso(),
  };
  store.notifications.push(notification);
  res.status(201).json({ notification });
});

// ---------------------------------------------------------------------------
// POS Sessions & Cash Control
// ---------------------------------------------------------------------------
app.get("/api/pos/:tenantId/sessions/active", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ session: withPosSessionDisplayName(store, getActiveSession(store)) });
});
app.get("/api/pos/:tenantId/sessions", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ sessions: [...store.sessions].reverse().map((session) => withPosSessionDisplayName(store, session)) });
});
app.post("/api/pos/:tenantId/sessions/open", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const existing = getActiveSession(store);
  if (existing) return res.json({ session: withPosSessionDisplayName(store, existing) });
  const ts = nowIso();
  const session = {
    id: `session-${store.nextSessionSeq++}`,
    register_name: req.body?.register_name || "Main Register",
    opened_by: req.body?.opened_by || req.authUser?.username || "admin",
    opened_by_user_id: req.authUser?.id || "admin",
    opening_balance: round2(req.body?.opening_balance || 0),
    counted_cash: 0,
    expected_cash: round2(req.body?.opening_balance || 0),
    discrepancy: 0,
    status: "active",
    notes: req.body?.notes || "",
    opened_at: ts,
    closed_at: "",
  };
  store.sessions.push(session);
  res.status(201).json({ session: withPosSessionDisplayName(store, session) });
});
app.post("/api/pos/:tenantId/sessions/:sessionId/close", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const session = store.sessions.find((s) => s.id === req.params.sessionId);
  if (!session) return res.status(404).json({ detail: "POS session not found" });
  const report = buildSessionReport(store, session.id);
  session.status = "closed";
  session.counted_cash = round2(req.body?.counted_cash ?? report.cash_control.expected_cash);
  session.expected_cash = report.cash_control.expected_cash;
  session.discrepancy = round2(session.counted_cash - session.expected_cash);
  session.closed_by = req.authUser?.username || "admin";
  session.closed_at = nowIso();
  session.notes = req.body?.notes || session.notes;
  res.json({ session: withPosSessionDisplayName(store, session), report: buildSessionReport(store, session.id) });
});
app.get("/api/pos/:tenantId/sessions/:sessionId/report", (req, res) => {
  const report = buildSessionReport(getTenant(req.params.tenantId), req.params.sessionId);
  if (!report) return res.status(404).json({ detail: "POS session not found" });
  res.json(report);
});
app.get("/api/pos/:tenantId/sessions/:sessionId/cash-movements", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ movements: store.cashMovements.filter((m) => m.session_id === req.params.sessionId) });
});
app.get("/api/pos/:tenantId/sessions/:sessionId/closing-check", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const openOrders = store.orders.filter((o) => o.session_id === req.params.sessionId && ["draft", "queued", "preparing", "ready"].includes(o.status));
  res.json({ can_close: openOrders.length === 0, open_orders: openOrders.length, unpaid_orders: 0, pending_cancellations: store.cancellationRequests.filter((c) => c.status === "pending").length });
});
app.post("/api/pos/:tenantId/cash-movements", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const session = getActiveSession(store);
  const movement = {
    id: store.nextMovementId++,
    session_id: req.body?.session_id || session?.id || "",
    type: req.body?.type || "cash_in",
    amount: round2(req.body?.amount || 0),
    reason: req.body?.reason || "",
    created_by: req.authUser?.username || "admin",
    created_at: nowIso(),
  };
  store.cashMovements.push(movement);
  res.status(201).json({ movement });
});
app.get("/api/pos/:tenantId/waiters", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const waiters = store.employees.filter((e) => e.is_active).map((e) => ({ id: e.id, name: e.full_name || `${e.first_name} ${e.last_name}`.trim(), position: e.position }));
  res.json({ waiters });
});
app.get("/api/pos/:tenantId/cashier/waiter-collection", (req, res) => {
  res.json({ waiters: [] });
});
app.post("/api/pos/:tenantId/cashier/waiter-collection/:paymentId/verify", (req, res) => {
  res.json({ status: "verified", payment_id: req.params.paymentId });
});
app.get("/api/pos/:tenantId/sync-events", (req, res) => {
  res.json({ events: getTenant(req.params.tenantId).syncEvents });
});

// ---------------------------------------------------------------------------
// Orders, Drafts, Payments, Cancellations
// ---------------------------------------------------------------------------
app.get("/api/orders/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  let orders = store.orders.map((o) => buildOrderWithPayments(store, o));
  if (req.query.status) orders = orders.filter((o) => o.status === req.query.status);
  res.json({ orders: orders.reverse() });
});
app.get("/api/orders/:tenantId/:orderId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  res.json({ order: buildOrderWithPayments(store, order) });
});
app.get("/api/orders/:tenantId/:orderId/group", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  res.json({ orders: [buildOrderWithPayments(store, order)] });
});

app.post("/api/orders/:tenantId/drafts", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const session = getActiveSession(store);
  const ts = nowIso();
  const order = {
    id: store.nextOrderId++,
    order_ref: String(store.nextOrderRef++),
    session_id: session?.id || "",
    table_number: String(req.body?.table_number || "Walk-in"),
    fulfillment_type: req.body?.fulfillment_type || "dine_in",
    waiter_name: req.body?.waiter_name || req.authUser?.employee_name || req.authUser?.username || "Unassigned",
    customer_name: req.body?.customer_name || "",
    notes: req.body?.notes || "",
    status: "draft",
    kitchen_station: req.body?.kitchen_station || "Main Kitchen",
    order_discount: Number(req.body?.order_discount || 0),
    service_charge_rate: Number(req.body?.service_charge_rate ?? store.settings.service_charge ?? 0),
    items: (req.body?.items || []).map((item, idx) => ({ ...item, line_id: item.line_id || `${Date.now()}-${idx + 1}`, status: item.status || "draft" })),
    created_by_user_id: req.authUser?.id || "",
    created_by_employee_id: req.authUser?.employee_id || "",
    created_by_role: req.authUser?.roles?.[0] || "",
    created_at: ts,
    updated_at: ts,
  };
  store.orders.push(order);
  syncTableStatus(store, order.table_number);
  res.status(201).json({ order: buildOrderWithPayments(store, order) });
});

app.put("/api/orders/:tenantId/:orderId/draft", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  Object.assign(order, {
    table_number: req.body?.table_number ?? order.table_number,
    waiter_name: req.body?.waiter_name ?? order.waiter_name,
    customer_name: req.body?.customer_name ?? order.customer_name,
    notes: req.body?.notes ?? order.notes,
    order_discount: req.body?.order_discount ?? order.order_discount,
    items: req.body?.items ?? order.items,
    updated_at: nowIso(),
  });
  syncTableStatus(store, order.table_number);
  res.json({ order: buildOrderWithPayments(store, order) });
});

app.delete("/api/orders/:tenantId/:orderId/draft", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const idx = store.orders.findIndex((o) => String(o.id) === req.params.orderId && o.status === "draft");
  if (idx === -1) return res.status(404).json({ detail: "Draft not found" });
  const [removed] = store.orders.splice(idx, 1);
  syncTableStatus(store, removed.table_number);
  res.json({ status: "deleted", order_id: removed.id });
});

app.post("/api/orders/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const session = getActiveSession(store);
  const ts = nowIso();
  const order = {
    id: store.nextOrderId++,
    order_ref: String(store.nextOrderRef++),
    session_id: req.body?.session_id || session?.id || "",
    table_number: String(req.body?.table_number || "Walk-in"),
    fulfillment_type: req.body?.fulfillment_type || "dine_in",
    waiter_name: req.body?.waiter_name || req.authUser?.employee_name || req.authUser?.username || "Unassigned",
    customer_name: req.body?.customer_name || "",
    notes: req.body?.notes || "",
    status: "queued",
    kitchen_station: req.body?.kitchen_station || "Main Kitchen",
    order_discount: Number(req.body?.order_discount || 0),
    service_charge_rate: Number(req.body?.service_charge_rate ?? store.settings.service_charge ?? 0),
    items: (req.body?.items || []).map((item, idx) => ({ ...item, line_id: item.line_id || `${Date.now()}-${idx + 1}`, status: item.status || "queued", is_cancelled: false })),
    created_by_user_id: req.authUser?.id || "",
    created_by_employee_id: req.authUser?.employee_id || "",
    created_by_role: req.authUser?.roles?.[0] || "",
    created_at: ts,
    updated_at: ts,
  };
  store.orders.push(order);
  syncTableStatus(store, order.table_number);
  broadcastOrderEvent(req.params.tenantId, { type: "order_created", order: formatKitchenOrder(store, order) });
  res.status(201).json({ order: buildOrderWithPayments(store, order) });
});

app.put("/api/orders/:tenantId/:orderId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  const prevTable = order.table_number;
  Object.assign(order, {
    table_number: req.body?.table_number ?? order.table_number,
    waiter_name: req.body?.waiter_name ?? order.waiter_name,
    customer_name: req.body?.customer_name ?? order.customer_name,
    notes: req.body?.notes ?? order.notes,
    order_discount: req.body?.order_discount ?? order.order_discount,
    service_charge_rate: req.body?.service_charge_rate ?? order.service_charge_rate,
    items: req.body?.items ?? order.items,
    updated_at: nowIso(),
  });
  syncTableStatus(store, prevTable);
  syncTableStatus(store, order.table_number);
  broadcastOrderEvent(req.params.tenantId, { type: "order_updated", order: formatKitchenOrder(store, order) });
  res.json({ order: buildOrderWithPayments(store, order) });
});

app.patch("/api/orders/:tenantId/:orderId/status", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  if (req.body?.status) order.status = req.body.status;
  order.updated_at = nowIso();
  syncTableStatus(store, order.table_number);
  broadcastOrderEvent(req.params.tenantId, { type: "order_status_updated", order: formatKitchenOrder(store, order) });
  res.json({ order: buildOrderWithPayments(store, order) });
});

app.patch("/api/orders/:tenantId/:orderId/items/:itemIndex/status", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  const idx = Number(req.params.itemIndex);
  if (!order.items[idx]) return res.status(404).json({ detail: "Order item not found" });
  order.items[idx].status = req.body?.status || order.items[idx].status;
  order.updated_at = nowIso();
  broadcastOrderEvent(req.params.tenantId, { type: "order_item_status_updated", order: formatKitchenOrder(store, order) });
  res.json({ order: buildOrderWithPayments(store, order) });
});

app.post("/api/orders/:tenantId/:orderId/payments", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  const method = canonicalPaymentMethod(req.body?.method || "Cash");
  const amount = round2(req.body?.amount || calculateOrderTotal(order));
  if (amount <= 0) return res.status(422).json({ detail: "Payment amount must be greater than zero" });
  const ts = nowIso();
  const payment = {
    id: store.nextPaymentId++,
    order_id: order.id,
    order_ref: order.order_ref,
    session_id: order.session_id || getActiveSession(store)?.id || "",
    method,
    amount,
    reference: req.body?.reference || `payment-${Date.now()}`,
    status: "captured",
    verification_status: method === "Cash" ? "verified" : "pending",
    collected_by_user_id: req.authUser?.id || "",
    collected_by_name: req.authUser?.employee_name || req.authUser?.username || "",
    table_number: order.table_number,
    table_name: getTableName(store, order.table_number),
    waiter_name: order.waiter_name,
    metadata: req.body?.metadata || {},
    created_at: ts,
  };
  store.payments.push(payment);
  const enriched = buildOrderWithPayments(store, order);
  if (enriched.balance_due <= 0.01 && order.status !== "completed") {
    order.status = "completed";
    order.updated_at = ts;
    syncTableStatus(store, order.table_number);
  }
  res.status(201).json({ payment, order: buildOrderWithPayments(store, order) });
});

app.get("/api/orders/:tenantId/:orderId/payments", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const payments = getPaymentsForOrder(store, req.params.orderId);
  const paidTotal = round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
  res.json({ payments, paid_total: paidTotal });
});

app.post("/api/orders/:tenantId/:orderId/items/:lineId/cancellation-request", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const reqRecord = {
    id: `cancel-${store.nextCancellationId++}`,
    order_id: req.params.orderId,
    line_id: req.params.lineId,
    reason: req.body?.reason || "",
    requested_by: req.authUser?.username || "",
    status: "pending",
    created_at: nowIso(),
  };
  store.cancellationRequests.push(reqRecord);
  res.status(201).json({ request: reqRecord });
});

app.get("/api/cancellation-requests/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ requests: store.cancellationRequests.filter((r) => r.status === "pending") });
});
app.get("/api/cancellation-requests/:tenantId/history", (req, res) => {
  res.json({ requests: [...getTenant(req.params.tenantId).cancellationRequests].reverse() });
});
app.post("/api/cancellation-requests/:tenantId/:requestId/decision", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const item = store.cancellationRequests.find((r) => String(r.id) === req.params.requestId);
  if (!item) return res.status(404).json({ detail: "Cancellation request not found" });
  item.status = req.body?.approve ? "approved" : "rejected";
  item.note = req.body?.note || "";
  item.decided_by = req.authUser?.username || "";
  item.decided_at = nowIso();
  if (req.body?.approve) {
    const order = store.orders.find((o) => String(o.id) === String(item.order_id));
    if (order) {
      const line = (order.items || []).find((l) => String(l.line_id) === String(item.line_id));
      if (line) line.is_cancelled = true;
    }
  }
  res.json({ request: item });
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
app.get("/api/reports/pos/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json(
    buildPosReport(store, {
      businessDate: String(req.query.business_date || ""),
      period: String(req.query.period || ""),
      fromDate: String(req.query.from_date || ""),
      toDate: String(req.query.to_date || ""),
      includeOrders: String(req.query.include_orders || "true").toLowerCase() !== "false",
    })
  );
});
app.get("/api/reports/transactions/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const sessionId = String(req.query.session_id || "");
  const list = sessionId ? store.payments.filter((p) => p.session_id === sessionId) : store.payments;
  res.json({ transactions: [...list].reverse() });
});
app.post("/api/reports/transactions/:tenantId/:paymentId/verify", (req, res) => {
  const payment = getTenant(req.params.tenantId).payments.find((p) => String(p.id) === req.params.paymentId);
  if (!payment) return res.status(404).json({ detail: "Payment not found" });
  payment.verification_status = "verified";
  payment.verification_note = req.body?.note || "";
  res.json({ transaction: payment });
});
app.post("/api/reports/transactions/:tenantId/:paymentId/not-received", (req, res) => {
  const payment = getTenant(req.params.tenantId).payments.find((p) => String(p.id) === req.params.paymentId);
  if (!payment) return res.status(404).json({ detail: "Payment not found" });
  payment.verification_status = "not_received";
  payment.verification_note = req.body?.note || "";
  res.json({ transaction: payment });
});
app.post("/api/reports/transactions/:tenantId/:paymentId/bank-verify", (req, res) => {
  const payment = getTenant(req.params.tenantId).payments.find((p) => String(p.id) === req.params.paymentId);
  if (!payment) return res.status(404).json({ detail: "Payment not found" });
  payment.verification_status = "verified";
  payment.bank_verification_status = "verified";
  payment.verification_note = req.body?.note || "";
  res.json({ transaction: payment });
});
app.post("/api/reports/transactions/:tenantId/:paymentId/bank-not-received", (req, res) => {
  const payment = getTenant(req.params.tenantId).payments.find((p) => String(p.id) === req.params.paymentId);
  if (!payment) return res.status(404).json({ detail: "Payment not found" });
  payment.verification_status = "not_received";
  payment.bank_verification_status = "not_received";
  payment.verification_note = req.body?.note || "";
  res.json({ transaction: payment });
});

// ---------------------------------------------------------------------------
// KDS
// ---------------------------------------------------------------------------
app.get("/api/kds/:tenantId/orders", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const active = store.orders
    .filter((o) => ["queued", "preparing", "ready", "completed"].includes(o.status))
    .map((o) => formatKitchenOrder(store, o));
  res.json({ orders: active });
});
app.patch("/api/kds/:tenantId/orders/:orderId/status", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const order = store.orders.find((o) => String(o.id) === req.params.orderId);
  if (!order) return res.status(404).json({ detail: "Order not found" });
  if (req.body?.status) order.status = req.body.status;
  order.updated_at = nowIso();
  syncTableStatus(store, order.table_number);
  const formatted = formatKitchenOrder(store, order);
  broadcastOrderEvent(req.params.tenantId, { type: "kds_order_status_updated", order: formatted });
  res.json({ order: formatted });
});
app.get("/api/kds/:tenantId/stations", (_req, res) => res.json({ stations: KITCHEN_STATIONS }));
app.get("/api/kds/:tenantId/printers", (req, res) => res.json({ printers: getTenant(req.params.tenantId).printers }));
app.get("/api/kds/:tenantId/print-jobs", (req, res) => res.json({ print_jobs: getTenant(req.params.tenantId).printJobs }));
app.get("/api/kds/:tenantId/performance", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const active = store.orders.filter((o) => SALE_ORDER_STATUSES.has(o.status));
  const byStation = new Map();
  for (const o of active) {
    const st = o.kitchen_station || "Main Kitchen";
    const entry = byStation.get(st) || { station: st, tickets: 0, completed: 0, items: 0 };
    entry.tickets += 1;
    entry.items += (o.items || []).reduce((s, i) => s + Number(i.qty || 0), 0);
    if (o.status === "completed") entry.completed += 1;
    byStation.set(st, entry);
  }
  res.json({ stations: [...byStation.values()], orders: active.slice(-100) });
});

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------
app.get("/api/inventory/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const includeInactive = String(req.query.include_inactive || "").toLowerCase() === "true";
  res.json({ items: includeInactive ? store.inventoryItems : store.inventoryItems.filter((i) => i.is_active) });
});
app.post("/api/inventory/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const ts = nowIso();
  const qty = Number(req.body?.quantity_on_hand || 0);
  const cost = Number(req.body?.unit_cost || 0);
  const reorder = Number(req.body?.reorder_point || 0);
  const item = {
    id: req.body?.id || slugify(req.body?.name || `item-${Date.now()}`),
    name: req.body?.name || "Inventory Item",
    category: req.body?.category || "General",
    unit: req.body?.unit || "unit",
    quantity_on_hand: qty,
    par_level: Number(req.body?.par_level || 0),
    reorder_point: reorder,
    reorder_qty: Number(req.body?.reorder_qty || 0),
    unit_cost: cost,
    stock_value: round2(qty * cost),
    status: qty <= reorder * 0.5 ? "critical" : qty <= reorder ? "low" : "healthy",
    supplier: req.body?.supplier || "",
    storage_location: req.body?.storage_location || "",
    is_active: true,
    created_at: ts,
    updated_at: ts,
  };
  store.inventoryItems.push(item);
  res.status(201).json({ item });
});
app.patch("/api/inventory/:tenantId/:itemId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const item = store.inventoryItems.find((i) => i.id === req.params.itemId);
  if (!item) return res.status(404).json({ detail: "Inventory item not found" });
  Object.assign(item, req.body);
  item.stock_value = round2(Number(item.quantity_on_hand || 0) * Number(item.unit_cost || 0));
  item.status = item.quantity_on_hand <= item.reorder_point * 0.5 ? "critical" : item.quantity_on_hand <= item.reorder_point ? "low" : "healthy";
  item.updated_at = nowIso();
  res.json({ item });
});
app.post("/api/inventory/:tenantId/adjustments", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const item = store.inventoryItems.find((i) => i.id === req.body?.item_id);
  if (!item) return res.status(404).json({ detail: "Inventory item not found" });
  const delta = Number(req.body?.quantity_delta ?? req.body?.delta ?? 0);
  item.quantity_on_hand = round2(Math.max(0, Number(item.quantity_on_hand || 0) + delta));
  item.stock_value = round2(item.quantity_on_hand * item.unit_cost);
  item.status = item.quantity_on_hand <= item.reorder_point * 0.5 ? "critical" : item.quantity_on_hand <= item.reorder_point ? "low" : "healthy";
  const movement = { id: `mov-${Date.now()}`, item_id: item.id, item_name: item.name, delta, reason: req.body?.reason || "adjustment", created_at: nowIso() };
  store.inventoryMovements.push(movement);
  res.json({ item, movement });
});
app.get("/api/inventory/:tenantId/movements", (req, res) => res.json({ movements: [...getTenant(req.params.tenantId).inventoryMovements].reverse() }));
app.get("/api/inventory/:tenantId/report", (req, res) => res.json(buildInventoryReport(getTenant(req.params.tenantId))));
app.get("/api/inventory/:tenantId/locations", (req, res) => res.json({ locations: getTenant(req.params.tenantId).stockLocations }));
app.get("/api/inventory/:tenantId/quants", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const quants = store.inventoryItems.map((i) => ({ item_id: i.id, item_name: i.name, location_id: "stock", location_name: "Main Stock", quantity: i.quantity_on_hand, unit: i.unit }));
  res.json({ quants });
});
app.get("/api/inventory/:tenantId/reservations", (req, res) => res.json({ reservations: getTenant(req.params.tenantId).stockReservations }));

// ---------------------------------------------------------------------------
// Employees & Attendance
// ---------------------------------------------------------------------------
app.get("/api/employees/:tenantId", (req, res) => res.json({ employees: getTenant(req.params.tenantId).employees }));
app.get("/api/employees/:tenantId/report", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({
    summary: { total: store.employees.length, active: store.employees.filter((e) => e.is_active).length, departments: store.departments.length },
    employees: store.employees,
    departments: store.departments,
  });
});
app.get("/api/employees/:tenantId/departments", (req, res) => res.json({ departments: getTenant(req.params.tenantId).departments }));
app.get("/api/employees/:tenantId/structure", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ departments: store.departments, employees: store.employees });
});
app.get("/api/employees/:tenantId/:employeeId", (req, res) => {
  const emp = getTenant(req.params.tenantId).employees.find((e) => e.id === req.params.employeeId);
  if (!emp) return res.status(404).json({ detail: "Employee not found" });
  res.json({ employee: emp });
});
app.post("/api/employees/:tenantId", (req, res) => {
  const store = getTenant(req.params.tenantId);
  const ts = nowIso();
  const id = slugify(`${req.body?.first_name || "emp"}-${req.body?.last_name || Date.now()}`);
  const employee = {
    ...req.body,
    id,
    employee_id: req.body?.employee_id || `EMP-${String(store.employees.length + 1).padStart(3, "0")}`,
    full_name: `${req.body?.first_name || ""} ${req.body?.last_name || ""}`.trim(),
    is_active: true,
    created_at: ts,
    updated_at: ts,
  };
  store.employees.push(employee);
  res.status(201).json({ employee });
});
app.patch("/api/employees/:tenantId/:employeeId", (req, res) => {
  const emp = getTenant(req.params.tenantId).employees.find((e) => e.id === req.params.employeeId);
  if (!emp) return res.status(404).json({ detail: "Employee not found" });
  Object.assign(emp, req.body);
  emp.full_name = `${emp.first_name || ""} ${emp.last_name || ""}`.trim();
  emp.updated_at = nowIso();
  res.json({ employee: emp });
});
app.get("/api/employees/:tenantId/:employeeId/skills", (req, res) => {
  res.json({ skills: getTenant(req.params.tenantId).skills.filter((s) => s.employee_id === req.params.employeeId) });
});
app.get("/api/employees/:tenantId/:employeeId/documents", (req, res) => {
  res.json({ documents: getTenant(req.params.tenantId).documents.filter((d) => d.employee_id === req.params.employeeId) });
});
app.get("/api/attendance/:tenantId/report", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ records: store.attendance, summary: { total_records: store.attendance.length } });
});

// ---------------------------------------------------------------------------
// Generic ERP modules
// ---------------------------------------------------------------------------
app.get("/api/modules/:tenantId/:module", (req, res) => {
  const store = getTenant(req.params.tenantId);
  res.json({ records: store.erpRecords.get(req.params.module) || [] });
});
app.get("/api/modules/:tenantId/:module/report", (req, res) => {
  const records = getTenant(req.params.tenantId).erpRecords.get(req.params.module) || [];
  res.json({ summary: { count: records.length, total_amount: round2(records.reduce((s, r) => s + Number(r.amount || 0), 0)) }, records });
});
app.post("/api/modules/:tenantId/:module", (req, res) => {
  const store = getTenant(req.params.tenantId);
  if (!store.erpRecords.has(req.params.module)) store.erpRecords.set(req.params.module, []);
  const record = { id: `${req.params.module}-${Date.now()}`, ...req.body, created_at: nowIso(), updated_at: nowIso() };
  store.erpRecords.get(req.params.module).push(record);
  res.status(201).json({ record });
});

// Stub any remaining unmigrated /api/* routes cleanly
app.all("/api/*", (_req, res) => {
  res.status(501).json({ error: "Not yet migrated" });
});

// ---------------------------------------------------------------------------
// Health & Static Frontend
// ---------------------------------------------------------------------------
app.get("/healthz", (_req, res) => res.json({ status: "ok" }));
const GOOGLE_MOBILE_ROOT = path.join(__dirname, "GOOGLE mobile app");
const GOOGLE_MOBILE_DIST = path.join(GOOGLE_MOBILE_ROOT, "dist-web");
app.use("/_expo", express.static(path.join(GOOGLE_MOBILE_DIST, "_expo")));
app.use("/assets/assets", express.static(path.join(GOOGLE_MOBILE_DIST, "assets", "assets")));
app.use("/assets/node_modules", express.static(path.join(GOOGLE_MOBILE_DIST, "assets", "node_modules")));
app.get("/google-mobile", (_req, res) => res.sendFile(path.join(GOOGLE_MOBILE_DIST, "index.html")));
app.get(["/mobile", "/mobile-admin"], (_req, res) => res.sendFile(path.join(FRONTEND_PATH, "mobile-preview.html")));
app.get("/erp", (_req, res) => res.sendFile(path.join(FRONTEND_PATH, "landing.html")));
app.get("/", (_req, res) => {
  try {
    const htmlPath = path.join(GOOGLE_MOBILE_DIST, "index.html");
    let html = fs.readFileSync(htmlPath, "utf8");
    const loginResult = handlePinLogin("tenant_001", MASTER_PINS[0] || "1142");
    const previewToken = loginResult?.body?.access_token || "";
    const injectedHead = `<style id="meekas-phone-shell">
      html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #E9E4DB !important; }
      #root {
        position: fixed !important;
        top: 50%;
        left: 50%;
        width: 390px !important;
        height: 844px !important;
        flex: none !important;
        border-radius: 36px;
        overflow: hidden;
        background: #F6F4F0;
        border: 9px solid #181512;
        box-shadow: 0 24px 64px rgba(28, 24, 20, 0.25), 0 0 0 2px #35302A;
        transform-origin: center center;
        transform: translate(-50%, -50%) scale(0.75);
        box-sizing: content-box;
      }
      @media (max-width: 430px) and (min-height: 660px) {
        html, body { background: #F6F4F0 !important; }
        #root {
          top: 0 !important; left: 0 !important;
          width: 100% !important; height: 100% !important;
          border: 0 !important; border-radius: 0 !important;
          box-shadow: none !important; transform: none !important;
        }
      }
      #meekas-err {
        display: none; position: fixed; inset: 16px; z-index: 99999;
        background: #fff; color: #b91c1c; border: 2px solid #b91c1c;
        border-radius: 12px; padding: 16px; font: 13px/1.4 monospace; white-space: pre-wrap; overflow: auto;
      }
    </style>
    <script>
      window.__MEEKAS_PREVIEW_TOKEN__ = ${JSON.stringify(previewToken)};
      try {
        if (window.__MEEKAS_PREVIEW_TOKEN__ && window.localStorage) {
          window.localStorage.setItem("meekas_google_admin_token", window.__MEEKAS_PREVIEW_TOKEN__);
        }
      } catch (e) {}
      function __meekasFit() {
        var el = document.getElementById("root");
        if (!el) return;
        var vw = window.innerWidth || 408;
        var vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 862;
        if (vw <= 430 && vh >= 660) { el.style.transform = "none"; return; }
        var scale = Math.min(Math.max(120, vw - 24) / 412, Math.max(200, vh - 24) / 866, 1);
        el.style.transform = "translate(-50%, -50%) scale(" + scale.toFixed(4) + ")";
      }
      window.addEventListener("DOMContentLoaded", __meekasFit);
      window.addEventListener("resize", __meekasFit);
      if (window.visualViewport) window.visualViewport.addEventListener("resize", __meekasFit);
      function __meekasShowErr(msg) {
        var box = document.getElementById("meekas-err");
        if (!box) { box = document.createElement("div"); box.id = "meekas-err"; document.body.appendChild(box); }
        box.style.display = "block";
        box.textContent = (box.textContent ? box.textContent + "\\n\\n" : "") + msg;
      }
      window.addEventListener("error", function(e) { __meekasShowErr("Error: " + (e.message || e.error)); });
      window.addEventListener("unhandledrejection", function(e) { __meekasShowErr("Unhandled: " + (e.reason && (e.reason.message || e.reason))); });
    </script>`;
    html = html.replace("</head>", injectedHead + "</head>");
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(html);
  } catch (err) {
    res.status(500).send("Preview load error: " + (err?.message || err));
  }
});
app.use(express.static(FRONTEND_PATH));

// ---------------------------------------------------------------------------
// HTTP + WebSocket server on port 3000 (0.0.0.0)
// ---------------------------------------------------------------------------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const kdsMatch = url.pathname.match(/^\/ws\/kds\/([^/]+)$/);
    const posMatch = url.pathname.match(/^\/ws\/pos\/([^/]+)$/);
    const match = kdsMatch || posMatch;
    if (!match) {
      socket.destroy();
      return;
    }
    const tenantId = decodeURIComponent(match[1]);
    const token = url.searchParams.get("access_token") || "";
    const user = getAuthenticatedUser(tenantId, token);
    if (!user) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const targetMap = kdsMatch ? kdsSockets : posSockets;
      addSocket(targetMap, tenantId, ws);
      ws.on("close", () => removeSocket(targetMap, tenantId, ws));
    });
  } catch {
    socket.destroy();
  }
});

async function seedPreviewShiftIfEmpty() {
  try {
    const store = getTenant("tenant_001");
    if (store.sessions.length > 0 || store.orders.length > 0) return;
    const base = `http://127.0.0.1:${PORT}`;
    const req = async (p, method = "GET", body, token = "") => {
      const headers = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${base}${p}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      return res.json().catch(() => ({}));
    };

    const auth = await req("/api/auth/tenant_001/pin-login", "POST", { pin: MASTER_PINS[0] || "1142" });
    const token = auth.access_token;
    if (!token) return;

    await req("/api/pos/tenant_001/sessions/open", "POST", { register_name: "Main Register", opening_balance: 5000 }, token);
    const { products = [] } = await req("/api/products/tenant_001", "GET", null, token);
    if (products.length === 0) return;
    const pick = (i) => products[i % products.length];

    const specs = [
      {
        table_number: "R 1",
        waiter_name: "Sara",
        items: [
          { product_id: pick(0).id, name: pick(0).name, category: pick(0).category, category_label: pick(0).category_label, price: pick(0).price, qty: 2 },
          { product_id: pick(12).id, name: pick(12).name, category: pick(12).category, category_label: pick(12).category_label, price: pick(12).price, qty: 2 },
        ],
        method: "Telebirr",
        status: "completed",
      },
      {
        table_number: "C 3",
        waiter_name: "Danait",
        items: [
          { product_id: pick(35).id, name: pick(35).name, category: pick(35).category, category_label: pick(35).category_label, price: pick(35).price, qty: 1 },
          { product_id: pick(42).id, name: pick(42).name, category: pick(42).category, category_label: pick(42).category_label, price: pick(42).price, qty: 2 },
        ],
        method: "CBE",
        status: "preparing",
      },
      {
        table_number: "V 1",
        waiter_name: "Mahlet",
        items: [
          { product_id: pick(22).id, name: pick(22).name, category: pick(22).category, category_label: pick(22).category_label, price: pick(22).price, qty: 1 },
          { product_id: pick(18).id, name: pick(18).name, category: pick(18).category, category_label: pick(18).category_label, price: pick(18).price, qty: 1 },
        ],
        method: "Abyssinia Bank",
        status: "queued",
        requestCancel: true,
      },
      {
        table_number: "B 2",
        waiter_name: "Sara",
        items: [
          { product_id: pick(6).id, name: pick(6).name, category: pick(6).category, category_label: pick(6).category_label, price: pick(6).price, qty: 3 },
        ],
        method: "Cash",
        status: "ready",
      },
      {
        table_number: "T 4",
        waiter_name: "Frehiwot",
        items: [
          { product_id: pick(8).id, name: pick(8).name, category: pick(8).category, category_label: pick(8).category_label, price: pick(8).price, qty: 2 },
          { product_id: pick(15).id, name: pick(15).name, category: pick(15).category, category_label: pick(15).category_label, price: pick(15).price, qty: 1 },
        ],
        method: "Yagout",
        status: "completed",
      },
    ];

    for (const spec of specs) {
      const { order } = await req(
        "/api/orders/tenant_001",
        "POST",
        { table_number: spec.table_number, waiter_name: spec.waiter_name, items: spec.items },
        token
      );
      if (!order) continue;
      await req(`/api/orders/tenant_001/${order.id}/payments`, "POST", { method: spec.method, amount: order.total }, token);
      if (spec.status !== "completed") {
        await req(`/api/kds/tenant_001/orders/${order.id}/status`, "PATCH", { status: spec.status }, token);
      }
      if (spec.requestCancel && order.items?.[0]) {
        await req(
          `/api/orders/tenant_001/${order.id}/items/${encodeURIComponent(order.items[0].line_id)}/cancellation-request`,
          "POST",
          { reason: "Guest changed order" },
          token
        );
      }
    }

    await req("/api/notifications/tenant_001", "POST", {
      title: "Bank check requested",
      message: "CBE transfer awaiting verification on Table C 3",
      level: "warning",
    }, token);
    await req("/api/notifications/tenant_001", "POST", {
      title: "Cancellation request",
      message: "Table V 1 requested an item cancellation",
      level: "danger",
    }, token);
  } catch (err) {
    console.warn("Preview seed skipped:", err?.message || err);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`MEEKA'S ERP server listening on http://${HOST}:${PORT}`);
  seedPreviewShiftIfEmpty();
});
