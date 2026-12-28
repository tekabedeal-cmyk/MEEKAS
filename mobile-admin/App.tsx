import { StatusBar } from "expo-status-bar";
import * as ScreenOrientation from "expo-screen-orientation";
import { LinearGradient } from "expo-linear-gradient";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Modal,
  BackHandler,
  Platform,
  Pressable,
  SafeAreaView,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useEffect } from "react";
import * as SecureStore from "expo-secure-store";
import { Ionicons } from "@expo/vector-icons";
import {
  loadAdminSnapshot,
  loadAttendanceReport,
  loadPeriodReport,
  loadSalesDetails,
  loadKitchenOrders,
  loadBankTransactions,
  loadPosSessionReport,
  reconcileBankTransaction,
  loadCancellationHistory,
  decideItemCancellation,
} from "./src/api";

const API_BASE = (
  process.env.EXPO_PUBLIC_API_BASE || "https://77.216.217.129"
).replace(/\/$/, "");
const TENANT_ID = process.env.EXPO_PUBLIC_TENANT_ID || "tenant_001";
type ThemePreference = "light" | "dark" | "system";
const THEME_PREFERENCE_KEY = "meekas-admin-theme-preference";
const adminTokenGet = async (key: string) =>
  Platform.OS === "web"
    ? (typeof window !== "undefined" ? window.localStorage.getItem(key) : null)
    : SecureStore.getItemAsync(key);
const adminTokenSet = async (key: string, value: string) => {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
};
const adminTokenDelete = async (key: string) => {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.localStorage.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
};
const bankIconAssets: Record<string, any> = {
  CBE: require("./assets/cbe.png"),
  Telebirr: require("./assets/telebirr.png"),
  "Abyssinia Bank": require("./assets/abby.png"),
  Yagout: require("./assets/yagout.png"),
};
const bankMethodColors: Record<string, string> = {
  Cash: "#9a6b06",
  CBE: "#a8753c",
  "CBE Birr": "#2d73b9",
  Telebirr: "#1765bd",
  "Abyssinia Bank": "#e39b08",
  "Other Bank": "#6d5aa8",
  Card: "#3156a3",
  Yagout: "#8d1717",
};
const bankFilterMethods = ["CBE", "Telebirr", "Abyssinia Bank", "Other Bank", "Card", "Yagout"];
const SPLASH_FOOD_MARKS: Array<{
  icon: keyof typeof Ionicons.glyphMap;
  top: string;
  left: string;
  size: number;
  tone: "gold" | "cream";
}> = [
  { icon: "cafe-outline", top: "10%", left: "9%", size: 52, tone: "gold" },
  { icon: "restaurant-outline", top: "7%", left: "39%", size: 64, tone: "cream" },
  { icon: "fast-food-outline", top: "13%", left: "72%", size: 56, tone: "gold" },
  { icon: "pizza-outline", top: "24%", left: "4%", size: 44, tone: "cream" },
  { icon: "ice-cream-outline", top: "27%", left: "82%", size: 48, tone: "gold" },
  { icon: "wine-outline", top: "38%", left: "13%", size: 58, tone: "gold" },
  { icon: "nutrition-outline", top: "40%", left: "78%", size: 47, tone: "cream" },
  { icon: "fish-outline", top: "54%", left: "5%", size: 50, tone: "cream" },
  { icon: "cafe-outline", top: "58%", left: "85%", size: 60, tone: "gold" },
  { icon: "restaurant-outline", top: "69%", left: "16%", size: 48, tone: "gold" },
  { icon: "fast-food-outline", top: "73%", left: "66%", size: 66, tone: "cream" },
  { icon: "ice-cream-outline", top: "84%", left: "7%", size: 54, tone: "cream" },
  { icon: "wine-outline", top: "86%", left: "48%", size: 45, tone: "gold" },
  { icon: "pizza-outline", top: "82%", left: "82%", size: 50, tone: "cream" },
];

function canonicalPaymentMethod(method: unknown) {
  const value = String(method || "").trim();
  if (value.toLowerCase() === "visa") return "Card";
  if (value.toLowerCase() === "mastercard") return "Yagout";
  return value;
}

function paymentMethodColor(method: unknown, fallback: string) {
  const label = canonicalPaymentMethod(method) || "Unknown";
  return bankMethodColors[label] || fallback;
}

function paymentMethodIcon(method: string): { image?: any; name?: keyof typeof Ionicons.glyphMap } {
  if (bankIconAssets[method]) return { image: bankIconAssets[method] };
  if (method === "Other Bank") return { name: "business-outline" };
  if (method === "Card" || method === "Visa") return { name: "card-outline" };
  if (method === "Yagout" || method === "Mastercard") return { image: bankIconAssets.Yagout };
  return { name: "swap-horizontal-outline" };
}

function formatCurrency(value: unknown) {
  const amount = Number(value || 0);
  return `${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0)} Br`;
}

function formatPaymentTime(value: unknown) {
  const date = new Date(String(value || ""));
  return Number.isNaN(date.getTime())
    ? "Time unavailable"
    : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function calculateMobileOrderTotal(order: any) {
  let total = (order?.items || []).reduce((sum: number, item: any) => {
    if (item?.is_cancelled) return sum;
    const price = Number(item?.price || 0);
    const quantity = Number(item?.qty || 0);
    const discount = Number(item?.discount || 0);
    return sum + price * quantity * (1 - discount / 100);
  }, 0);
  const orderDiscount = Number(order?.order_discount || 0);
  const serviceChargeRate = Number(order?.service_charge_rate || 0);
  if (orderDiscount) total *= 1 - orderDiscount / 100;
  if (serviceChargeRate) total *= 1 + serviceChargeRate / 100;
  return Number.isFinite(total) ? Number(total.toFixed(2)) : 0;
}

function isMobileSaleOrder(order: any) {
  return ["queued", "preparing", "ready", "completed"].includes(String(order?.status || "").toLowerCase());
}

function kitchenSentDate(value: unknown) {
  const date = new Date(String(value || ""));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatKitchenElapsed(value: unknown, now: number) {
  const sent = kitchenSentDate(value);
  if (!sent) return "Time unavailable";
  const elapsedSeconds = Math.max(0, Math.floor((now - sent.getTime()) / 1000));
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;
  return hours > 0
    ? `${hours}h ${String(minutes).padStart(2, "0")}m`
    : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function formatKitchenSentTime(value: unknown) {
  const sent = kitchenSentDate(value);
  return sent
    ? sent.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "Time unavailable";
}

function formatSessionDate(value: unknown) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "--";
  return `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getFullYear()).slice(-2)}`;
}

function cancellationDateKey(value: unknown) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Addis_Ababa", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (name: string) => parts.find((entry) => entry.type === name)?.value || "00";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function cancellationDayLabel(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString([], { weekday: "short", day: "2-digit", month: "short" });
}

export default function App() {
  const deviceColorScheme = useColorScheme();
  const [pin, setPin] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<any>(null);
  const [waiterReport, setWaiterReport] = useState<any>(null);
  const [session, setSession] = useState<any>(null);
  const [sessionReport, setSessionReport] = useState<any>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [posSessionReports, setPosSessionReports] = useState<Record<string, any>>({});
  const [selectedPosSession, setSelectedPosSession] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [cancellations, setCancellations] = useState<any[]>([]);
  const [cancellationHistory, setCancellationHistory] = useState<any[]>([]);
  const [cancellationDay, setCancellationDay] = useState<string | null>(null);
  const [cancellationSession, setCancellationSession] = useState<string | null>(null);
  const [selectedCancellation, setSelectedCancellation] = useState<any>(null);
  const [cancellationDecisionBusy, setCancellationDecisionBusy] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [booting, setBooting] = useState(true);
  const [screen, setScreen] = useState<
    | "home"
    | "orders"
    | "banks"
    | "reports"
    | "waiters"
    | "sessions"
    | "foodBeverages"
    | "inventory"
    | "hr"
    | "cancellations"
    | "finances"
    | "salesDetails"
    | "display"
    | "messages"
  >("home");
  const [kitchenOrders, setKitchenOrders] = useState<any[]>([]);
  const [bankTransactions, setBankTransactions] = useState<any[]>([]);
  const [bankSessionId, setBankSessionId] = useState<string>("");
  const [bankMethodFilter, setBankMethodFilter] = useState<string>("");
  const bankFilterPulse = useRef(new Animated.Value(1)).current;
  const [bankTotalsTrackWidth, setBankTotalsTrackWidth] = useState(0);
  const bankTotalsMarquee = useRef(new Animated.Value(0)).current;
  const [bankBusyId, setBankBusyId] = useState<number | null>(null);
  const [bankAnimatingId, setBankAnimatingId] = useState<number | null>(null);
  const [cashPaymentsModalVisible, setCashPaymentsModalVisible] = useState(false);
  const [cashPayments, setCashPayments] = useState<any[]>([]);
  const [cashPaymentsLoading, setCashPaymentsLoading] = useState(false);
  const [selectedCashSession, setSelectedCashSession] = useState<string | null>(null);
  const [paymentHistoryModalVisible, setPaymentHistoryModalVisible] = useState(false);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [paymentHistoryLoading, setPaymentHistoryLoading] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string | null>(null);
  const [selectedPaymentDay, setSelectedPaymentDay] = useState<string | null>(null);
  const bankCheckPulse = useRef(new Animated.Value(1)).current;
  const [displayCategory, setDisplayCategory] = useState<"kitchen" | "juice" | "cake" | "barista" | "coffee">("kitchen");
  const [displayStatus, setDisplayStatus] = useState<"all" | "queued" | "preparing" | "ready" | "completed">("all");
  const [displayClock, setDisplayClock] = useState(Date.now());
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [selectedOrderDay, setSelectedOrderDay] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [selectedWaiter, setSelectedWaiter] = useState<any>(null);
  const [selectedAttendanceStatus, setSelectedAttendanceStatus] = useState<"Present" | "Absent" | null>(null);
  const [reportSort, setReportSort] = useState<"items" | "revenue">("items");
  const [waiterSort, setWaiterSort] = useState<"orders" | "revenue">("revenue");
  const [waiterPeriod, setWaiterPeriod] = useState<
    "daily" | "weekly" | "monthly"
  >("daily");
  const [financePeriod, setFinancePeriod] = useState<
    "daily" | "weekly" | "monthly"
  >("daily");
  const [financeReport, setFinanceReport] = useState<any>(null);
  const [salesDetails, setSalesDetails] = useState<any>(null);
  const [lastSevenSalesDetails, setLastSevenSalesDetails] = useState<any>(null);
  const [selectedSalesDay, setSelectedSalesDay] = useState<string | null>(null);
  const today = new Date();
  const [salesFrom, setSalesFrom] = useState(
    new Date(today.getFullYear(), today.getMonth(), today.getDate()),
  );
  const [salesTo, setSalesTo] = useState(
    new Date(today.getFullYear(), today.getMonth(), today.getDate()),
  );
  const [hrReport, setHrReport] = useState<any>(null);
  const [hrPeriod, setHrPeriod] = useState<"daily" | "weekly" | "monthly">(
    "daily",
  );
  const [hrDate, setHrDate] = useState(
    new Date(today.getFullYear(), today.getMonth(), today.getDate()),
  );
  const [datePicker, setDatePicker] = useState<"from" | "to" | "hr" | null>(
    null,
  );
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>("light");
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const bootPulse = useRef(new Animated.Value(0)).current;
  const themeMode: "dark" | "light" =
    themePreference === "system"
      ? deviceColorScheme === "dark" ? "dark" : "light"
      : themePreference;
  const { height: deviceHeight } = useWindowDimensions();
  const palette =
    (themeMode as string) === "dark"
      ? {
          bg: "#17130b",
          surface: "#211b10",
          border: "#5b4515",
          text: "#fff8e6",
          muted: "#c7bda7",
          gold: "#d8a928",
        }
      : {
          // The day theme uses the soft, food-inspired palette from the
          // approved reference while keeping the existing component tree and
          // spacing unchanged.
          bg: "#fffaf0",
          surface: "#fffdf8",
          border: "#ead8ae",
          text: "#21180b",
          muted: "#766b59",
          gold: "#c99510",
        };
  const pageAccentByScreen: Record<string, string> = {
    home: "#c99510",
    orders: "#ed8a36",
    reports: "#7d5bc6",
    waiters: "#7d5bc6",
    sessions: "#3b82c4",
    foodBeverages: "#d28a2e",
    inventory: "#4d8a74",
    hr: "#3b82c4",
    cancellations: "#dd675d",
    finances: "#2d9d72",
    salesDetails: "#5c78c8",
    display: "#159a9c",
    messages: "#d28a2e",
  };
  const pageAccent = pageAccentByScreen[screen] || palette.gold;
  const pageTintByScreen: Record<string, string> = {
    home: "#fffaf0",
    orders: "#fff4e8",
    reports: "#f4efff",
    waiters: "#f4efff",
    sessions: "#eef7ff",
    foodBeverages: "#fff6e5",
    inventory: "#eef8f3",
    hr: "#eef7ff",
    cancellations: "#fff0ef",
    finances: "#edf9f2",
    salesDetails: "#f0f4ff",
    display: "#edfafa",
    messages: "#fff6e5",
  };
  const pageTint = themeMode === "light"
    ? pageTintByScreen[screen] || palette.surface
    : palette.surface;
  const accentSurface = (accent: string, lightSurface: string) =>
    themeMode === "light" ? lightSurface : `${accent}16`;
  const neutralRowSurface = themeMode === "light" ? "#f7eee5" : palette.surface;
  const themedCard = {
    backgroundColor: pageTint,
    borderColor: pageAccent,
    shadowColor: themeMode === "light" ? pageAccent : "#000000",
    shadowOpacity: themeMode === "light" ? 0.16 : 0.28,
    shadowRadius: themeMode === "light" ? 16 : 10,
    shadowOffset: { width: 0, height: themeMode === "light" ? 7 : 4 },
    elevation: themeMode === "light" ? 4 : 3,
  };
  const themedCardTitle = { color: palette.text };
  const themedCardText = { color: palette.muted };
  const themedDepth = {
    shadowColor: themeMode === "light" ? "#b86b32" : "#000000",
    shadowOpacity: themeMode === "light" ? 0.15 : 0.25,
    shadowRadius: themeMode === "light" ? 12 : 8,
    shadowOffset: { width: 0, height: themeMode === "light" ? 5 : 3 },
    elevation: themeMode === "light" ? 3 : 2,
  };
  const themedInset = {
    backgroundColor: themeMode === "light" ? "#fff7ef" : "#2b2110",
    borderColor: palette.border,
    borderWidth: 1,
    ...themedDepth,
  };
  const themedToggle = {
    borderColor: pageAccent,
    backgroundColor: pageTint,
    ...themedDepth,
  };
  const themedToggleActive = { backgroundColor: pageAccent };
  const themedPageHeader = {
    backgroundColor: pageTint,
    borderColor: pageAccent,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    shadowColor: pageAccent,
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  };
  const deviceBreath = Math.max(14, Math.min(34, Math.round(deviceHeight * 0.018)));
  const rankedItems = [...(sessionReport?.top_items || [])].sort((a, b) =>
    reportSort === "items"
      ? Number(b.qty || 0) - Number(a.qty || 0)
      : Number(b.revenue || 0) - Number(a.revenue || 0),
  );
  // Home metrics are live-register metrics.  Historical and date-range
  // reporting continues to use `report` on the dedicated report screens.
  const liveSummary = session ? sessionReport?.summary || {} : {};
  const rankedWaiters = [...(waiterReport?.waiter_totals || [])].sort((a, b) =>
    waiterSort === "orders"
      ? Number(b.orders || 0) - Number(a.orders || 0)
      : Number(b.revenue || 0) - Number(a.revenue || 0),
  );
  const selectedWaiterOrders = selectedWaiter
    ? (waiterReport?.orders || []).filter(
        (order: any) =>
          String(order.waiter_name || "Unassigned") ===
          String(selectedWaiter.name),
      )
    : [];
  const selectedWaiterAverage = selectedWaiter?.orders
    ? Number(selectedWaiter.revenue || 0) / Number(selectedWaiter.orders || 1)
    : 0;
  const selectedAttendanceRecords = selectedAttendanceStatus
    ? (hrReport?.records || []).filter((employee: any) =>
        selectedAttendanceStatus === "Present"
          ? String(employee.status || "").toLowerCase() === "present"
          : String(employee.status || "").toLowerCase() === "absent",
      )
    : [];
  const selectedPosSessionReport = selectedPosSession
    ? posSessionReports[String(selectedPosSession.id)] || (String(selectedPosSession.id) === String(session?.id) ? sessionReport : null)
    : null;
  const selectedDailySalesOrders = selectedSalesDay
    ? (lastSevenSalesDetails?.orders || []).filter((order: any) => {
        const created = new Date(String(order.created_at || ""));
        return isMobileSaleOrder(order) && !Number.isNaN(created.getTime()) && dateKey(created) === selectedSalesDay;
      })
    : [];
  const visibleKitchenOrders = displayStatus === "all"
    ? kitchenOrders
    : kitchenOrders.filter((order: any) => String(order.status || "queued").toLowerCase() === displayStatus);
  const cashBankTotal = bankTransactions
    .filter((payment: any) => String(payment.method || "").toLowerCase() === "cash")
    .reduce((total: number, payment: any) => total + Number(payment.amount || 0), 0);
  const bankTransferTotals = Object.entries(
    bankTransactions.reduce((totals: Record<string, number>, payment: any) => {
      const method = canonicalPaymentMethod(payment.method);
      if (!method || method.toLowerCase() === "cash") return totals;
      const amount = Number(payment.amount || 0);
      if (amount > 0) totals[method] = (totals[method] || 0) + amount;
      return totals;
    }, {}),
  )
    .map(([method, amount]) => ({ method, amount: Number(amount) }))
    .sort((a, b) => b.amount - a.amount);
  const bankMarqueeIconSize = Math.max(10, 16 - Math.max(0, bankTransferTotals.length - 2) * 1.5);
  const bankMarqueeIconCount = Math.min(4, Math.max(2, Math.ceil(4 / Math.max(1, bankTransferTotals.length))));
  const bankMarqueeSeparatorWidth = bankMarqueeIconCount * (bankMarqueeIconSize + 12);
  const cashSessionRows = (() => {
    const today = new Date();
    today.setHours(23, 59, 59, 999);
    const firstDay = new Date(today);
    firstDay.setHours(0, 0, 0, 0);
    firstDay.setDate(firstDay.getDate() - 6);
    const grouped = new Map<string, any>();
    cashPayments.forEach((payment: any) => {
      const sessionId = String(payment.session_id || "");
      const created = new Date(String(payment.created_at || ""));
      if (!sessionId || Number.isNaN(created.getTime()) || created < firstDay || created > today) return;
      const existing = grouped.get(sessionId) || { sessionId, payments: [], total: 0, latestAt: created.toISOString() };
      existing.payments.push(payment);
      existing.total += Number(payment.amount || 0);
      if (created.getTime() > new Date(existing.latestAt).getTime()) existing.latestAt = created.toISOString();
      grouped.set(sessionId, existing);
    });
    return Array.from(grouped.values())
      .map((row: any) => ({
        ...row,
        displayName: sessions.find((item: any) => String(item.id || "") === row.sessionId)?.display_name || row.sessionId,
        payments: row.payments.sort((a: any, b: any) => {
        const aTime = new Date(String(a.created_at || "")).getTime();
        const bTime = new Date(String(b.created_at || "")).getTime();
        return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0) || Number(b.id || 0) - Number(a.id || 0);
        })
      }))
      .sort((a: any, b: any) => new Date(b.latestAt).getTime() - new Date(a.latestAt).getTime());
  })();
  const paymentHistoryDays = (() => {
    const today = new Date();
    today.setHours(23, 59, 59, 999);
    const firstDay = new Date(today);
    firstDay.setHours(0, 0, 0, 0);
    firstDay.setDate(firstDay.getDate() - 6);
    const rows: any[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const day = new Date(firstDay);
      day.setDate(firstDay.getDate() + offset);
      const dayKey = dateKey(day);
      const dayPayments = paymentHistory.filter((payment: any) => {
        const created = new Date(String(payment.created_at || ""));
        return selectedPaymentMethod && canonicalPaymentMethod(payment.method) === selectedPaymentMethod && !Number.isNaN(created.getTime()) && created >= firstDay && created <= today && dateKey(created) === dayKey;
      });
      const events = new Map<string, any>();
      dayPayments.forEach((payment: any) => {
        const eventId = String(payment.payment_event_id || `payment-row-${payment.id}`);
        const existing = events.get(eventId);
        if (existing) {
          existing.amount += Number(payment.amount || 0);
          existing.payments.push(payment);
          existing.receivedAmount = Math.max(existing.receivedAmount, Number(payment.received_amount ?? payment.amount ?? 0));
          existing.tipAmount = Math.max(existing.tipAmount, Number(payment.tip_amount || 0));
        } else {
          events.set(eventId, { ...payment, payment_event_id: eventId, amount: Number(payment.amount || 0), receivedAmount: Number(payment.received_amount ?? payment.amount ?? 0), tipAmount: Number(payment.tip_amount || 0), payments: [payment] });
        }
      });
      const payments = Array.from(events.values()).sort((a: any, b: any) => new Date(String(b.created_at || "")).getTime() - new Date(String(a.created_at || "")).getTime());
      if (payments.length) rows.unshift({ dayKey, payments, total: payments.reduce((sum: number, payment: any) => sum + Number(payment.receivedAmount || payment.amount || 0), 0) });
    }
    return rows;
  })();
  const selectedPaymentDetailGroups = (() => {
    if (!selectedPaymentDay || !selectedPaymentMethod) return [];
    const groups = new Map<string, any>();
    paymentHistory.filter((payment: any) => {
      const created = new Date(String(payment.created_at || ""));
      return canonicalPaymentMethod(payment.method) === selectedPaymentMethod && !Number.isNaN(created.getTime()) && dateKey(created) === selectedPaymentDay;
    }).forEach((payment: any) => {
      const eventId = String(payment.payment_event_id || `payment-row-${payment.id}`);
      const existing = groups.get(eventId);
      if (existing) {
        existing.amount += Number(payment.amount || 0);
        existing.payments.push(payment);
        existing.receivedAmount = Math.max(existing.receivedAmount, Number(payment.received_amount ?? payment.amount ?? 0));
        existing.tipAmount = Math.max(existing.tipAmount, Number(payment.tip_amount || 0));
      } else {
        groups.set(eventId, { ...payment, payment_event_id: eventId, amount: Number(payment.amount || 0), receivedAmount: Number(payment.received_amount ?? payment.amount ?? 0), tipAmount: Number(payment.tip_amount || 0), payments: [payment] });
      }
    });
    return Array.from(groups.values()).sort((a: any, b: any) => new Date(String(b.created_at || "")).getTime() - new Date(String(a.created_at || "")).getTime());
  })();
  const cancellationDays = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date();
    date.setDate(date.getDate() - offset);
    const key = cancellationDateKey(date);
    return { key, count: cancellationHistory.filter((entry) => cancellationDateKey(entry.requested_at) === key).length };
  });
  const selectedDayRequests = cancellationHistory.filter((entry) => cancellationDateKey(entry.requested_at) === cancellationDay);
  const cancellationSessions = Array.from(new Map(selectedDayRequests.map((entry) => {
    const key = String(entry.session_id || "unknown-session");
    const sessionRequests = selectedDayRequests.filter((candidate) => String(candidate.session_id || "unknown-session") === key);
    const sessionRecord = sessions.find((candidate: any) => String(candidate.id) === key);
    return [key, { id: key, label: sessionRecord?.display_name || sessionRecord?.name || sessionRecord?.session_name || entry.session_name || entry.session_label || (key === "unknown-session" ? "Session unavailable" : key), count: sessionRequests.length }];
  })).values());
  const selectedSessionRequests = selectedDayRequests.filter((entry) => String(entry.session_id || "unknown-session") === cancellationSession);
  useEffect(() => {
    bankTotalsMarquee.stopAnimation();
    if (!bankTotalsTrackWidth || !bankTransferTotals.length) {
      bankTotalsMarquee.setValue(0);
      return;
    }
    const animation = Animated.loop(
      Animated.timing(bankTotalsMarquee, {
        toValue: -(bankTotalsTrackWidth + bankMarqueeSeparatorWidth),
        duration: Math.max(8500, bankTotalsTrackWidth * 20),
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [bankTotalsTrackWidth, bankTransferTotals.length, bankMarqueeSeparatorWidth]);
  const bankPaymentEvents = Array.from(
    bankTransactions
      .filter((payment: any) => String(payment.method || "").toLowerCase() !== "cash")
      .reduce((events: Map<string, any>, payment: any) => {
        const eventId = String(payment.payment_event_id || `payment-row-${payment.id}`);
        const existing = events.get(eventId);
        if (existing) {
          existing.amount = Number(existing.amount || 0) + Number(payment.amount || 0);
          existing.payment_ids.push(Number(payment.id));
          existing.payments.push(payment);
          return events;
        }
        events.set(eventId, {
          ...payment,
          payment_event_id: eventId,
          amount: Number(payment.amount || 0),
          received_amount: Number(payment.received_amount ?? payment.amount ?? 0),
          tip_amount: Number(payment.tip_amount || 0),
          payment_ids: [Number(payment.id)],
          payments: [payment],
        });
        return events;
      }, new Map<string, any>()),
  )
    .map(([, event]) => event)
    .filter((event: any) => Boolean(bankMethodFilter) && canonicalPaymentMethod(event.method) === bankMethodFilter)
    .sort((a: any, b: any) => {
      const aTime = new Date(String(a.created_at || "")).getTime();
      const bTime = new Date(String(b.created_at || "")).getTime();
      const timeDifference = (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
      return timeDifference || Number(b.id || 0) - Number(a.id || 0);
    });
  const bankPaymentGroups = Array.from(
    bankPaymentEvents.reduce((groups: Map<string, any[]>, payment: any) => {
      const method = canonicalPaymentMethod(payment.method) || "Unknown";
      const group = groups.get(method) || [];
      group.push(payment);
      groups.set(method, group);
      return groups;
    }, new Map<string, any[]>()),
  );
  const lastSevenSalesRows = (() => {
    const end = new Date();
    end.setHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    const rows: { dayKey: string; orders: any[]; revenue: number }[] = [];
    if (start > end) return rows;
    for (const day = new Date(end); day >= start; day.setDate(day.getDate() - 1)) {
      const dayKey = dateKey(day);
      const dayOrders = (lastSevenSalesDetails?.orders || []).filter((order: any) => {
      const created = new Date(String(order.created_at || ""));
      return isMobileSaleOrder(order) && !Number.isNaN(created.getTime()) && dateKey(created) === dayKey;
    });
      rows.push({ dayKey, orders: dayOrders, revenue: dayOrders.reduce((total: number, order: any) => total + calculateMobileOrderTotal(order), 0) });
    }
    return rows;
  })();
  const lastSevenOrdersRows = (() => {
    const orderMap = new Map<string, any>();
    (lastSevenSalesDetails?.orders || []).forEach((order: any) => orderMap.set(String(order.id), order));
    // Prefer the live register copy so today's rows reflect the latest status
    // while the seven-day history is refreshed less often.
    (sessionReport?.orders || []).forEach((order: any) => orderMap.set(String(order.id), order));
    const orders = Array.from(orderMap.values());
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 6);
    const rows: { dayKey: string; orders: any[]; revenue: number }[] = [];
    for (const day = new Date(today); day >= start; day.setDate(day.getDate() - 1)) {
      const dayKey = dateKey(day);
      const dayOrders = orders
        .filter((order: any) => {
          const created = new Date(String(order.created_at || ""));
          return !Number.isNaN(created.getTime()) && dateKey(created) === dayKey;
        })
        .sort((a: any, b: any) => new Date(String(b.created_at || "")).getTime() - new Date(String(a.created_at || "")).getTime());
      const revenue = dayOrders
        .filter(isMobileSaleOrder)
        .reduce((total: number, order: any) => total + calculateMobileOrderTotal(order), 0);
      rows.push({ dayKey, orders: dayOrders, revenue });
    }
    return rows;
  })();
  const selectedOrderDayRow = selectedOrderDay
    ? lastSevenOrdersRows.find((row) => row.dayKey === selectedOrderDay)
    : null;

  function selectBankMethod(method: string) {
    setBankMethodFilter(method);
    bankFilterPulse.setValue(1);
    Animated.sequence([
      Animated.timing(bankFilterPulse, { toValue: 1.2, duration: 150, useNativeDriver: true }),
      Animated.spring(bankFilterPulse, { toValue: 1.14, friction: 6, tension: 120, useNativeDriver: true }),
    ]).start();
    if (method !== "all") void openPaymentMethodHistory(method);
  }

  async function signIn() {
    if (!/^\d{4}$/.test(pin)) {
      setError("Enter the four-digit admin PIN.");
      return;
    }
    if (!API_BASE) {
      setError("The admin app API is not configured yet.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `${API_BASE}/api/auth/${TENANT_ID}/pin-login`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.detail || "PIN sign-in failed.");
      setToken(payload.access_token || null);
      if (payload.access_token)
        await adminTokenSet(
          "meekas-admin-access-token",
          payload.access_token,
        );
      setPin("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "PIN sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function loadDashboard() {
    if (!token || !API_BASE) return;
    setLoadingReport(true);
    setError("");
    try {
      const snapshot = await loadAdminSnapshot({
        baseUrl: API_BASE,
        tenantId: TENANT_ID,
        token,
      });
      setReport(snapshot.report);
      setWaiterReport(snapshot.waiterReport);
      setFinanceReport(snapshot.waiterReport);
      setSession(snapshot.session);
      setSessionReport(snapshot.sessionReport);
      setSessions(snapshot.sessions);
      setNotifications(snapshot.notifications);
      setCancellations(snapshot.cancellations);
      const bankSourceSessionId = String(snapshot.session?.id || snapshot.sessions?.[0]?.id || "");
      if (bankSourceSessionId) {
        try {
          const bankPayload = await loadBankTransactions({
            baseUrl: API_BASE,
            tenantId: TENANT_ID,
            token,
            sessionId: bankSourceSessionId,
          });
          setBankSessionId(bankSourceSessionId);
          setBankTransactions(bankPayload.transactions || []);
        } catch (bankError) {
          console.warn("Bank transactions could not be loaded:", bankError);
          setBankSessionId(bankSourceSessionId);
          setBankTransactions([]);
        }
      } else {
        setBankSessionId("");
        setBankTransactions([]);
      }
      setLastUpdated(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Dashboard could not be loaded.";
      if (/invalid|expired|authorization|token/i.test(message)) {
        await adminTokenDelete("meekas-admin-access-token");
        setToken(null);
        setSession(null);
        setSessionReport(null);
        setReport(null);
        setWaiterReport(null);
        setError("Your admin session expired. Enter the PIN again.");
      } else {
        setError(message);
      }
    } finally {
      setLoadingReport(false);
    }
  }

  async function refreshCancellationData() {
    if (!token || !API_BASE) return;
    try {
      const [pendingResponse, history] = await Promise.all([
        fetch(`${API_BASE}/api/cancellation-requests/${TENANT_ID}`, { headers: { Authorization: `Bearer ${token}` } }),
        loadCancellationHistory({ baseUrl: API_BASE, tenantId: TENANT_ID, token, days: 7 }),
      ]);
      const pendingPayload = await pendingResponse.json().catch(() => ({}));
      if (!pendingResponse.ok) throw new Error(pendingPayload.detail || "Pending cancellations could not be loaded.");
      setCancellations(pendingPayload.requests || []);
      setCancellationHistory(history);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancellation history could not be loaded.");
    }
  }

  async function decideCancellationRequest(request: any, approve: boolean) {
    if (!request?.id || !token || cancellationDecisionBusy) return;
    setCancellationDecisionBusy(true);
    try {
      await decideItemCancellation({
        baseUrl: API_BASE,
        tenantId: TENANT_ID,
        token,
        requestId: String(request.id),
        approve,
      });
      setSelectedCancellation((current: any) => String(current?.id || '') === String(request.id) ? null : current);
      await refreshCancellationData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancellation decision could not be saved.");
    } finally {
      setCancellationDecisionBusy(false);
    }
  }

  async function decideSelectedCancellation(approve: boolean) {
    return decideCancellationRequest(selectedCancellation, approve);
  }

  async function refreshLiveSessionReport() {
    if (!token || !API_BASE || !session?.id) return;
    try {
      const payload = await loadPosSessionReport({
        baseUrl: API_BASE,
        tenantId: TENANT_ID,
        token,
        sessionId: String(session.id),
      });
      setSessionReport(payload);
    } catch (err) {
      console.warn("Live session report could not be refreshed:", err);
    }
  }

  async function changeWaiterPeriod(period: "daily" | "weekly" | "monthly") {
    if (period === waiterPeriod || !token || !API_BASE) return;
    setWaiterPeriod(period);
    setSelectedWaiter(null);
    try {
      setLoadingReport(true);
      setWaiterReport(
        await loadPeriodReport({
          baseUrl: API_BASE,
          tenantId: TENANT_ID,
          token,
          period,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Waiter report could not be loaded.",
      );
    } finally {
      setLoadingReport(false);
    }
  }

  async function changeFinancePeriod(period: "daily" | "weekly" | "monthly") {
    if (period === financePeriod || !token || !API_BASE) return;
    setFinancePeriod(period);
    try {
      setLoadingReport(true);
      setFinanceReport(
        await loadPeriodReport({
          baseUrl: API_BASE,
          tenantId: TENANT_ID,
          token,
          period,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Finance report could not be loaded.",
      );
    } finally {
      setLoadingReport(false);
    }
  }

  function dateKey(value: Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }

  async function loadSelectedSalesDetails() {
    if (!token || !API_BASE) return;
    const fromDate = dateKey(salesFrom);
    const toDate = dateKey(salesTo);
    if (fromDate > toDate) {
      setError("The start date must be before the end date.");
      return;
    }
    try {
      setLoadingReport(true);
      setError("");
      setSalesDetails(
        await loadSalesDetails({
          baseUrl: API_BASE,
          tenantId: TENANT_ID,
          token,
          fromDate,
          toDate,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Sales details could not be loaded.",
      );
    } finally {
      setLoadingReport(false);
    }
  }

  async function loadLastSevenSalesDetails(anchorDate = new Date()) {
    if (!token || !API_BASE) return;
    const to = new Date(anchorDate);
    const from = new Date(anchorDate);
    from.setDate(from.getDate() - 6);
    try {
      setLoadingReport(true);
      setError("");
      setLastSevenSalesDetails(await loadSalesDetails({
        baseUrl: API_BASE,
        tenantId: TENANT_ID,
        token,
        fromDate: dateKey(from),
        toDate: dateKey(to),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Daily sales could not be loaded.");
    } finally {
      setLoadingReport(false);
    }
  }

  async function loadHrReport(date = hrDate, period = hrPeriod) {
    if (!token || !API_BASE) return;
    try {
      setLoadingReport(true);
      setError("");
      setHrReport(
        await loadAttendanceReport({
          baseUrl: API_BASE,
          tenantId: TENANT_ID,
          token,
          date: dateKey(date),
          period,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Attendance report could not be loaded.",
      );
    } finally {
      setLoadingReport(false);
    }
  }

  async function changeHrPeriod(period: "daily" | "weekly" | "monthly") {
    setHrPeriod(period);
    await loadHrReport(hrDate, period);
  }

  async function loadKitchenDisplay() {
    if (!token) return;
    try {
      const payload = await loadKitchenOrders({
        baseUrl: API_BASE,
        tenantId: TENANT_ID,
        token,
      });
      setKitchenOrders(payload.orders || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kitchen display could not be loaded.");
    }
  }

  async function loadBankReport() {
    if (!token || !API_BASE) return;
    const sourceSessionId = String(session?.id || sessions[0]?.id || "");
    if (!sourceSessionId) {
      setBankSessionId("");
      setBankTransactions([]);
      return;
    }
    try {
      setLoadingReport(true);
      const payload = await loadBankTransactions({
        baseUrl: API_BASE,
        tenantId: TENANT_ID,
        token,
        sessionId: sourceSessionId,
      });
      setBankSessionId(sourceSessionId);
      setBankTransactions(payload.transactions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bank report could not be loaded.");
    } finally {
      setLoadingReport(false);
    }
  }

  async function openCashPayments() {
    if (!token || !API_BASE) return;
    setCashPaymentsModalVisible(true);
    setCashPaymentsLoading(true);
    try {
      const payload = await loadBankTransactions({ baseUrl: API_BASE, tenantId: TENANT_ID, token });
      const rows = (payload.transactions || [])
        .filter((payment: any) => String(payment.method || "").toLowerCase() === "cash")
        .sort((a: any, b: any) => {
          const aTime = new Date(String(a.created_at || "")).getTime();
          const bTime = new Date(String(b.created_at || "")).getTime();
          return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0) || Number(b.id || 0) - Number(a.id || 0);
        });
      setCashPayments(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cash payments could not be loaded.");
      setCashPayments([]);
    } finally {
      setCashPaymentsLoading(false);
    }
  }

  async function openPaymentMethodHistory(method: string) {
    if (!token || !API_BASE) return;
    setSelectedPaymentMethod(method);
    setSelectedPaymentDay(null);
    setPaymentHistoryModalVisible(false);
    setPaymentHistoryLoading(true);
    try {
      const payload = await loadBankTransactions({ baseUrl: API_BASE, tenantId: TENANT_ID, token });
      setPaymentHistory((payload.transactions || []).filter((payment: any) => String(payment.method || "").toLowerCase() !== "cash"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment history could not be loaded.");
      setPaymentHistory([]);
    } finally {
      setPaymentHistoryLoading(false);
    }
  }

  async function reconcileBank(paymentId: number | number[], action: "verify" | "not-received") {
    if (!token || !API_BASE) return;
    const paymentIds = Array.isArray(paymentId) ? paymentId : [paymentId];
    const animationId = paymentIds[0];
    try {
      setBankBusyId(animationId);
      if (action === "verify") {
        setBankAnimatingId(animationId);
        bankCheckPulse.setValue(1);
        Animated.sequence([
          Animated.timing(bankCheckPulse, { toValue: 1.22, duration: 140, useNativeDriver: true }),
          Animated.timing(bankCheckPulse, { toValue: 1, duration: 140, useNativeDriver: true }),
        ]).start();
      }
      await Promise.all(paymentIds.map((id) => reconcileBankTransaction({
          baseUrl: API_BASE,
          tenantId: TENANT_ID,
          token,
          paymentId: id,
          action,
          note: action === "not-received" ? "Marked not received during daily reconciliation" : "Received and reconciled",
        })));
      await loadBankReport();
      if (selectedPaymentMethod) {
        const payload = await loadBankTransactions({ baseUrl: API_BASE, tenantId: TENANT_ID, token });
        setPaymentHistory((payload.transactions || []).filter((payment: any) => String(payment.method || "").toLowerCase() !== "cash"));
      }
      if (action === "not-received") await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment reconciliation failed.");
    } finally {
      setBankBusyId(null);
      setBankAnimatingId(null);
    }
  }

  async function refreshApp() {
    await loadDashboard();
    if (screen === "display") await loadKitchenDisplay();
    if (screen === "banks") await loadBankReport();
    if (screen === "orders") await loadLastSevenSalesDetails();
  }

  async function loadPosSessionReports() {
    if (!token || !API_BASE) return;
    const recentSessions = sessions.slice(0, 7);
    if (!recentSessions.length) {
      setPosSessionReports({});
      return;
    }
    try {
      const reports = await Promise.all(
        recentSessions.map(async (item: any) => [
          String(item.id),
          await loadPosSessionReport({
            baseUrl: API_BASE,
            tenantId: TENANT_ID,
            token,
            sessionId: String(item.id),
          }),
        ] as const),
      );
      setPosSessionReports(Object.fromEntries(reports));
    } catch (err) {
      setError(err instanceof Error ? err.message : "POS session reports could not be loaded.");
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, [token]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const [pendingResponse, historyResponse] = await Promise.all([
          fetch(`${API_BASE}/api/cancellation-requests/${TENANT_ID}`, { headers: { Authorization: `Bearer ${token}` } }),
          fetch(`${API_BASE}/api/cancellation-requests/${TENANT_ID}/history?days=7`, { headers: { Authorization: `Bearer ${token}` } }),
        ]);
        const [pending, history] = await Promise.all([pendingResponse.json(), historyResponse.json()]);
        if (active && pendingResponse.ok && historyResponse.ok) {
          setCancellations(pending.requests || []);
          setCancellationHistory(history.requests || []);
        }
      } catch { /* the reconnect and periodic refresh provide recovery */ }
    };
    const connect = () => {
      if (!active) return;
      const socketBase = API_BASE.replace(/^http/, "ws");
      socket = new WebSocket(`${socketBase}/ws/pos/${TENANT_ID}?access_token=${encodeURIComponent(token)}`);
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data || "{}"));
          if (["CANCELLATION_REQUESTED", "CANCELLATION_DECIDED"].includes(String(message.event || ""))) {
            if (message.event === "CANCELLATION_REQUESTED" && message.data?.notification) {
              const notification = message.data.notification;
              setNotifications((current) => [notification, ...current.filter((entry: any) => String(entry.id) !== String(notification.id))]);
            }
            void refresh();
          }
        } catch { /* ignore malformed socket messages */ }
      };
      socket.onclose = () => { if (active) reconnectTimer = setTimeout(connect, 4000); };
      socket.onerror = () => socket?.close();
    };
    connect();
    const fallback = setInterval(() => { if (screen === "cancellations") void refresh(); }, 20000);
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(fallback);
      socket?.close();
    };
  }, [token, screen]);
  useEffect(() => {
    if (screen === "cancellations") void refreshCancellationData();
  }, [screen, token]);
  useEffect(() => {
    if (!token || screen !== "orders") return;
    void refreshLiveSessionReport();
    void loadLastSevenSalesDetails();
    const timer = setInterval(() => void refreshLiveSessionReport(), 10000);
    return () => clearInterval(timer);
  }, [token, screen, session?.id]);

  useEffect(() => {
    if (!token || screen !== "banks") return;
    void loadBankReport();
  }, [token, screen, session?.id, sessions[0]?.id]);

  useEffect(() => {
    if (!token || screen !== "sessions") return;
    void loadPosSessionReports();
    const timer = setInterval(() => void refreshLiveSessionReport(), 10000);
    return () => clearInterval(timer);
  }, [token, screen, sessions.length]);

  useEffect(() => {
    if (!token || screen !== "salesDetails") return;
    void loadLastSevenSalesDetails();
    const timer = setInterval(() => void loadLastSevenSalesDetails(), 10000);
    return () => clearInterval(timer);
  }, [token, screen]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (selectedCancellation) {
          setSelectedCancellation(null);
          return true;
        }
        if (cancellationSession) {
          setCancellationSession(null);
          return true;
        }
        if (cancellationDay) {
          setCancellationDay(null);
          return true;
        }
        if (selectedOrder) {
          setSelectedOrder(null);
          return true;
        }
        if (selectedOrderDay) {
          setSelectedOrderDay(null);
          return true;
        }
        if (selectedItem) {
          setSelectedItem(null);
          return true;
        }
        if (selectedWaiter) {
          setSelectedWaiter(null);
          return true;
        }
        if (selectedPosSession) {
          setSelectedPosSession(null);
          return true;
        }
        if (selectedSalesDay) {
          setSelectedSalesDay(null);
          return true;
        }
        if (screen !== "home") {
          setScreen("home");
          return true;
        }
        return false;
      },
    );
    return () => subscription.remove();
  }, [screen, selectedItem, selectedOrder, selectedOrderDay, selectedWaiter, selectedPosSession, selectedSalesDay, selectedCancellation, cancellationSession, cancellationDay]);

  useEffect(() => {
    if (screen !== "display") {
      if (Platform.OS !== "web") void ScreenOrientation.unlockAsync();
      return;
    }
    if (Platform.OS !== "web") void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    void loadKitchenDisplay();
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const connectKitchenSocket = () => {
      if (!active || !token) return;
      const socketBase = API_BASE.replace(/^http/, "ws");
      socket = new WebSocket(`${socketBase}/ws/kds/${TENANT_ID}?access_token=${encodeURIComponent(token)}`);
      socket.onmessage = (event) => {
        if (!active) return;
        try {
          const message = JSON.parse(String(event.data || "{}"));
          const eventName = String(message.event || "");
          const incoming = message.data;
          if (!incoming || !incoming.id) return;
          if (eventName === "ORDER_CANCELLED") {
            setKitchenOrders((current) => current.filter((order: any) => String(order.id) !== String(incoming.id)));
            return;
          }
          setKitchenOrders((current) => {
            const index = current.findIndex((order: any) => String(order.id) === String(incoming.id));
            if (index < 0) return [incoming, ...current];
            const next = [...current];
            next[index] = { ...next[index], ...incoming };
            return next;
          });
        } catch {
          // Ignore malformed socket messages; the fallback refresh remains authoritative.
        }
      };
      socket.onclose = () => {
        if (active) reconnectTimer = setTimeout(connectKitchenSocket, 5000);
      };
      socket.onerror = () => socket?.close();
    };
    connectKitchenSocket();
    const fallbackTimer = setInterval(() => void loadKitchenDisplay(), 30000);
    const clockTimer = setInterval(() => setDisplayClock(Date.now()), 1000);
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
      clearInterval(fallbackTimer);
      clearInterval(clockTimer);
    };
  }, [screen, token]);

  useEffect(() => {
    const minimumSplash = new Promise<void>((resolve) =>
      setTimeout(resolve, 5000),
    );
    void Promise.all([
      adminTokenGet("meekas-admin-access-token"),
      adminTokenGet(THEME_PREFERENCE_KEY),
      minimumSplash,
    ])
      .then(([savedToken, savedTheme]) => {
        if (savedToken) setToken(savedToken);
        if (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") {
          setThemePreference(savedTheme);
        }
      })
      .finally(() => setBooting(false));
  }, []);

  function chooseTheme(nextTheme: ThemePreference) {
    setThemePreference(nextTheme);
    setAppearanceOpen(false);
    void adminTokenSet(THEME_PREFERENCE_KEY, nextTheme);
  }

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(bootPulse, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(bootPulse, {
          toValue: 0,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    ).start();
  }, [bootPulse]);

  if (booting) {
    const logoScale = bootPulse.interpolate({
      inputRange: [0, 1],
      outputRange: [0.97, 1.025],
    });
    const logoOpacity = bootPulse.interpolate({
      inputRange: [0, 1],
      outputRange: [0.9, 1],
    });
    return (
      <SafeAreaView
        style={[styles.safe, styles.splash, { backgroundColor: "#000000" }]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.splashFoodField,
            { opacity: bootPulse.interpolate({ inputRange: [0, 1], outputRange: [0.48, 0.72] }) },
          ]}
        >
          {SPLASH_FOOD_MARKS.map((mark, index) => {
            const color = mark.tone === "gold" ? "#d8a928" : "#fff8e6";
            return (
              <View
                key={`${mark.icon}-${index}`}
                style={[
                  styles.splashFoodMark,
                  {
                    width: mark.size,
                    height: mark.size,
                    borderRadius: mark.size / 2,
                    top: mark.top as any,
                    left: mark.left as any,
                    borderColor: mark.tone === "gold" ? "rgba(216,169,40,0.30)" : "rgba(255,248,230,0.19)",
                  },
                ]}
              >
                <Ionicons name={mark.icon} size={Math.round(mark.size * 0.45)} color={color} />
              </View>
            );
          })}
        </Animated.View>
        <Animated.Image
          source={require("./assets/icon-main.png")}
          style={[
            styles.splashLogo,
            { opacity: logoOpacity, transform: [{ scale: logoScale }] },
          ]}
          resizeMode="contain"
        />
      </SafeAreaView>
    );
  }

  if (!token) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]}>
        <StatusBar style={(themeMode as string) === "dark" ? "light" : "dark"} />
        <View style={styles.container}>
          <Text style={[styles.eyebrow, { color: palette.gold }]}>
            MEEKAS
          </Text>
          <Text style={[styles.title, { color: palette.text }]}>
            Admin mobile
          </Text>
          <Text style={[styles.subtitle, { color: palette.muted }]}>
            Enter your admin PIN to view reports and administrative information.
          </Text>
          <TextInput
            value={pin}
            onChangeText={(value) =>
              setPin(value.replace(/\D/g, "").slice(0, 4))
            }
            keyboardType="number-pad"
            secureTextEntry
            maxLength={4}
            placeholder="••••"
            placeholderTextColor="#776b54"
            style={[
              styles.pin,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
            accessibilityLabel="Admin PIN"
          />
          {!!error && <Text style={styles.error}>{error}</Text>}
          <Pressable
            style={[styles.button, busy && styles.buttonDisabled]}
            onPress={signIn}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color="#17130b" />
            ) : (
              <Text style={styles.buttonText}>Continue</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]}>
      <StatusBar style={(themeMode as string) === "dark" ? "light" : "dark"} />
      <View pointerEvents="none" style={styles.backgroundArt}>
        <LinearGradient
          colors={themeMode === "dark" ? ["#17130b", "#211b10", "#17130b"] : ["#fbf6ee", "#f1e4d6", "#fbf6ee"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.artOrb, styles.artOrbGold]} />
        <View style={[styles.artOrb, styles.artOrbPeach]} />
        <View style={styles.artRingLarge} />
        <View style={styles.artRingSmall} />
        <Text style={[styles.artGlyph, styles.artGlyphTop]}>✦</Text>
        <Text style={[styles.artGlyph, styles.artGlyphBottom]}>◌</Text>
        <Text style={[styles.artGlyph, styles.artGlyphCoffee]}>☕</Text>
        <Text style={[styles.artGlyph, styles.artGlyphPlate]}>◉</Text>
        <Text style={[styles.artGlyph, styles.artGlyphLeaf]}>⌁</Text>
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          styles.dashboardContainer,
          screen !== "display" && {
            paddingTop: 52 + deviceBreath,
            paddingBottom: 100 + deviceBreath,
          },
          screen === "display" && styles.displayContainer,
        ]}
        refreshControl={
          <RefreshControl
            refreshing={loadingReport}
            onRefresh={() => void refreshApp()}
            tintColor={palette.gold}
            colors={[palette.gold]}
          />
        }
      >
        {screen !== "display" && <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            <View style={styles.headerLogoFrame}>
              <Image
                source={require("./assets/icon-main.png")}
                style={styles.headerLogoStroke}
                resizeMode="contain"
              />
              <Image
                source={require("./assets/icon-main.png")}
                style={styles.headerLogo}
                resizeMode="contain"
              />
            </View>
            <Text style={[styles.brandTitle, { color: palette.text }]}>
              MEEKAS
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              style={[styles.appearanceButton, { borderColor: palette.border, backgroundColor: palette.surface, ...themedDepth }]}
              accessibilityRole="button"
              accessibilityLabel="Choose app appearance"
              onPress={() => setAppearanceOpen(true)}
            >
              <Ionicons
                name={themeMode === "dark" ? "moon" : "sunny"}
                size={18}
                color={palette.gold}
              />
            </Pressable>
            <Pressable
              style={[
                styles.signOutButton,
                {
                  borderColor: palette.border,
                  backgroundColor:
                    themeMode === "light" ? "rgba(255,255,255,0.56)" : "transparent",
                  ...themedDepth,
                },
              ]}
              accessibilityLabel="Sign out"
              onPress={() => {
                void adminTokenDelete("meekas-admin-access-token");
                setToken(null);
                setReport(null);
              }}
            >
              <Text style={[styles.signOutText, { color: palette.gold }]}>
                Sign out
              </Text>
            </Pressable>
          </View>
        </View>}
        {screen !== "reports" &&
          screen !== "waiters" &&
          screen !== "orders" &&
          screen !== "banks" &&
          screen !== "finances" &&
          screen !== "salesDetails" &&
          screen !== "hr" &&
          screen !== "messages" &&
          screen !== "sessions" &&
          screen !== "foodBeverages" &&
          screen !== "display" && (
            <View
              style={[
                styles.statusBanner,
                {
                  backgroundColor: session
                    ? themeMode === "light" ? "#eef2e8" : "#1b2a20"
                    : themeMode === "light" ? "#f8eee4" : "#2b2110",
                  borderColor: session ? "#6d7b5b" : pageAccent,
                  ...themedDepth,
                  shadowColor: session ? "#6d7b5b" : pageAccent,
                },
              ]}
            >
              <View>
                <Text style={[styles.statusTitle, { color: palette.text }]}>
                  {session ? "Register is open" : "Register is closed"}
                </Text>
                <Text style={[styles.statusMeta, { color: palette.muted }]}>
                  {lastUpdated
                    ? `Updated at ${lastUpdated}`
                    : "Loading the latest ERP snapshot"}
                </Text>
              </View>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: session ? "#18b981" : "#9b8f78" },
                ]}
              />
            </View>
          )}
        {loadingReport && !report && (
          <ActivityIndicator color={palette.gold} style={styles.loader} />
        )}
        {!!error && <Text style={styles.error}>{error}</Text>}
        {screen === "home" && (
            <View style={styles.tabs}>
              {(["home", "orders", "waiters", "sessions", "inventory"] as const).map(
                (item) => (
                  <Pressable
                    key={item}
                    style={[
                      styles.tab,
                      item === "sessions" && styles.foodBeveragesTab,
                      item === "inventory" && styles.inventoryTab,
                      {
                        backgroundColor:
                        screen === item ? palette.gold : palette.surface,
                        borderColor:
                        screen === item ? palette.gold : palette.border,
                      },
                      screen === item && styles.tabActive,
                    ]}
                    onPress={() => setScreen(item === "sessions" ? "foodBeverages" : item)}
                  >
                    <Text
                      style={[
                        styles.tabText,
                        item === "sessions" && styles.foodBeveragesTabText,
                        screen === item && styles.tabTextActive,
                        { color: screen === item ? "#17130b" : palette.text },
                      ]}
                    >
                      {item === "sessions" ? "F&B" : item === "inventory" ? "Inventory" : item}
                    </Text>
                  </Pressable>
                ),
              )}
            </View>
          )}
        {screen === "reports" && (
          <View style={[styles.pageHeader, themedPageHeader]}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={pageAccent} />
            </Pressable>
            <Text style={[styles.pageTitle, { color: palette.text }]}>
              Performances
            </Text>
          </View>
        )}
        {screen === "waiters" && (
          <View style={[styles.pageHeader, themedPageHeader]}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={pageAccent} />
            </Pressable>
            <Text style={[styles.pageTitle, { color: palette.text }]}>
              Waiters
            </Text>
            <View style={styles.periodButtons}>
              {(["daily", "weekly", "monthly"] as const).map((period) => (
                <Pressable
                  key={period}
                  style={[
                    styles.periodButton,
                    themedToggle,
                    waiterPeriod === period && styles.sortButtonActive,
                    waiterPeriod === period && themedToggleActive,
                  ]}
                  onPress={() => void changeWaiterPeriod(period)}
                >
                  <Text
                    style={[
                      styles.periodText,
                      waiterPeriod === period && styles.sortTextActive,
                    ]}
                  >
                    {period}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        {screen === "messages" && (
          <>
            <View style={styles.bankPageHeading}>
              <Pressable
                style={styles.reportBack}
                accessibilityLabel="Back home"
                onPress={() => setScreen("home")}
              >
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <Text style={[styles.pageTitle, { color: palette.text }]}>Inbox</Text>
            </View>
            <ScrollView style={styles.messageDetailsList} nestedScrollEnabled>
              {notifications.map((item: any, index: number) => {
                const metadata = item.metadata || {};
                const attachments = Array.isArray(metadata.attachments)
                  ? metadata.attachments
                  : [];
                return (
                  <View
                    key={String(item.id || index)}
                    style={[styles.messageDetailCard, themedCard]}
                  >
                    <View style={styles.messageDetailHeader}>
                      <View style={[styles.messageStatusDot, { backgroundColor: item.severity === "critical" ? "#d34a4a" : palette.gold }]} />
                      <View style={styles.messageCopy}>
                        <Text style={[styles.messageTitle, { color: palette.text }]}>{item.title || "ERP update"}</Text>
                        <Text style={[styles.messagePreview, { color: palette.muted }]}>
                          {metadata.sender_name || metadata.sender || "ERP user"} · {item.created_at || "Time unavailable"}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.messageBody, { color: palette.text }]}>{item.message || "No message content"}</Text>
                    {!!attachments.length && (
                      <View style={styles.messageAttachments}>
                        {attachments.map((attachment: any, attachmentIndex: number) => (
                          <View key={`${item.id || index}-attachment-${attachmentIndex}`} style={[styles.messageAttachment, { borderColor: palette.border }]}>
                            <Ionicons name="document-text-outline" size={16} color={palette.gold} />
                            <Text numberOfLines={1} style={[styles.messagePreview, { color: palette.muted }]}>{attachment.name || attachment.filename || "Attachment"}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })}
              {!notifications.length && <Text style={[styles.messageEmpty, { color: palette.muted }]}>No messages available</Text>}
            </ScrollView>
          </>
        )}
        {screen === "orders" && (
          <View style={styles.bankPageHeading}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={pageAccent} />
            </Pressable>
            <Text style={[styles.pageTitle, { color: palette.text }]}>
              Orders
            </Text>
          </View>
        )}
        {screen === "display" && (
          <View style={styles.displayScreen}>
            <View style={[styles.displayTopBar, { borderBottomColor: pageAccent, backgroundColor: pageTint }]}>
              <Pressable
                style={styles.reportBack}
                accessibilityLabel="Back home"
                onPress={() => setScreen("home")}
              >
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <View style={styles.displayLiveDot} />
            </View>
            <View style={styles.displayBody}>
              <View style={[styles.displayStations, { backgroundColor: themeMode === "light" ? "#eee3d8" : "#211b10", borderRightColor: `${pageAccent}55` }]}>
                {([
                  ["kitchen", "Kitchen", "restaurant-outline"],
                  ["juice", "Juice", "cafe-outline"],
                  ["cake", "Cake", "ice-cream-outline"],
                  ["barista", "Barista", "cafe-outline"],
                  ["coffee", "Traditional coffee", "cafe-outline"],
                ] as const).map(([id, label, icon]) => (
                  <Pressable
                    key={id}
                    style={[styles.displayStation, displayCategory === id && styles.displayStationActive]}
                    onPress={() => setDisplayCategory(id)}
                  >
                    <Ionicons name={icon as any} size={18} color={displayCategory === id ? palette.gold : palette.muted} />
                    <Text style={[styles.displayStationText, { color: displayCategory === id ? palette.text : palette.muted }]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={[styles.displayContent, { backgroundColor: themeMode === "light" ? "#f7f1e9" : "#211b1b" }]}>
                {displayCategory !== "kitchen" ? (
                  <View style={styles.displayComingSoon}>
                    <Ionicons name="time-outline" size={32} color={palette.gold} />
                    <Text style={[styles.displayComingSoonText, { color: palette.text }]}>Coming soon</Text>
                  </View>
                ) : (
                  <ScrollView contentContainerStyle={styles.displayOrders} showsVerticalScrollIndicator={false}>
                    <View style={styles.displayStatusRail}>
                      {(["all", "queued", "preparing", "ready", "completed"] as const).map((status) => (
                        <Pressable key={status} style={[styles.displayStatusLabel, displayStatus === status && styles.displayStatusActive]} onPress={() => setDisplayStatus(status)}>
                          {status !== "all" && <View style={[styles.displayStatusDot, { backgroundColor: status === "queued" ? "#f59e0b" : status === "preparing" ? "#d8a928" : status === "ready" ? "#18b981" : "#64748b" }]} />}
                          <Text style={[styles.displayStatusText, { color: displayStatus === status ? palette.text : palette.muted }]}>{status === "all" ? "All" : status === "queued" ? "New" : status}</Text>
                          {status !== "all" && <Text style={[styles.displayStatusCount, { color: displayStatus === status ? palette.gold : palette.muted }]}>{kitchenOrders.filter((order: any) => String(order.status || "queued").toLowerCase() === status).length}</Text>}
                        </Pressable>
                      ))}
                    </View>
                    <View style={styles.displayGrid}>
                      {visibleKitchenOrders.map((order: any) => {
                        const sentAt = order.sent_at || order.kitchen_sent_at || order.created_at;
                        const orderStatus = String(order.status || "queued").toLowerCase();
                        return (
                          <View key={String(order.id)} style={[styles.displayTicket, { backgroundColor: themeMode === "light" ? "#fffaf4" : "rgba(35,25,20,0.96)", borderColor: palette.border, borderLeftColor: orderStatus === "ready" ? "#18b981" : orderStatus === "preparing" ? palette.gold : orderStatus === "completed" ? "#64748b" : "#f59e0b" }]}>
                            <Text style={[styles.displayTicketTitle, { color: palette.text }]}>{order.table_name || order.table_number || "Walk-in"}</Text>
                            <Text style={[styles.displayTicketStatus, { color: palette.gold }]}>{orderStatus === "queued" ? "New" : order.status || "Preparing"}</Text>
                            <Text style={[styles.displayTicketTiming, { color: palette.muted }]}>Sent {formatKitchenSentTime(sentAt)} · {formatKitchenElapsed(sentAt, displayClock)}</Text>
                            {(order.items || []).map((item: any, index: number) => <Text key={`${order.id}-${index}`} style={[styles.displayItem, { color: palette.text }]}>{item.qty}× {item.name}</Text>)}
                          </View>
                        );
                      })}
                    </View>
                  </ScrollView>
                )}
              </View>
            </View>
          </View>
        )}
        {screen === "finances" && (
          <View style={[styles.pageHeader, themedPageHeader]}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={pageAccent} />
            </Pressable>
            <Text style={[styles.pageTitle, { color: palette.text }]}>
              Finances
            </Text>
            <View style={styles.periodButtons}>
              {(["daily", "weekly", "monthly"] as const).map((period) => (
                <Pressable
                  key={period}
                  style={[
                    styles.periodButton,
                    themedToggle,
                    financePeriod === period && styles.sortButtonActive,
                    financePeriod === period && themedToggleActive,
                  ]}
                  onPress={() => void changeFinancePeriod(period)}
                >
                  <Text
                    style={[
                      styles.periodText,
                      financePeriod === period && styles.sortTextActive,
                    ]}
                  >
                    {period}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        {screen === "salesDetails" && (
          <View style={styles.bankPageHeading}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={pageAccent} />
            </Pressable>
            <Text style={[styles.pageTitle, { color: palette.text }]}>
              Sales details
            </Text>
          </View>
        )}
        {screen === "home" && (
          <View style={styles.metrics}>
            <Metric
              size="wide"
              icon="bag-handle-outline"
              label=""
              value={formatCurrency(liveSummary.revenue)}
              pulse={bootPulse}
              palette={palette}
              themeMode={themeMode}
              accent="#c99510"
              tint="#fff8e8"
              onPress={() => {
                setScreen("sessions");
              }}
            />
            <BankCard
              pulse={bootPulse}
              palette={palette}
              themeMode={themeMode}
              onPress={() => {
                setScreen("banks");
                void loadBankReport();
              }}
            />
            <Metric
              icon="lock-open-outline"
              label="KDS"
              value=""
              labelFontSize={20}
              pulse={bootPulse}
              palette={palette}
              themeMode={themeMode}
              accent="#159a9c"
              tint="#eefafa"
              onPress={() => setScreen("display")}
            />
            <Pressable
              style={[
                styles.metric,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  ...themedDepth,
                },
              ]}
              onPress={() => {
                setScreen("salesDetails");
              }}
            >
              <LinearGradient
                pointerEvents="none"
                colors={["rgba(92,120,200,0.18)", "rgba(92,120,200,0)"]}
                style={styles.metricGlow}
              />
              <Animated.View
                style={[
                  styles.metricIcon,
                  {
                  backgroundColor: themeMode === "light" ? "#f0f4ff" : "rgba(92,120,200,0.18)",
                    borderColor: "rgba(92,120,200,0.38)",
                    transform: [
                      {
                        scale: bootPulse.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.96, 1.04],
                        }),
                      },
                      { perspective: 500 },
                      {
                        rotateY: bootPulse.interpolate({
                          inputRange: [0, 1],
                          outputRange: ["-2deg", "2deg"],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <Ionicons
                  name="calendar-outline"
                  size={32}
                  color="#5c78c8"
                />
              </Animated.View>
              <View style={styles.metricCopy}>
                <Text style={[styles.metricLabel, { color: palette.muted, fontSize: 20 }]}> 
                  Sales
                </Text>
              </View>
            </Pressable>
          </View>
        )}
        {screen === "home" && (
          <>
            <View style={styles.quickGrid}>
              {[
                {
                  label: "Performances",
                  icon: "bar-chart-outline",
                  hint: "Explore performance",
                  target: "reports" as const,
                  accent: "#7d5bc6",
                  tint: "#f4efff",
                },
                {
                  label: "HR",
                  icon: "people-outline",
                  hint: "",
                  target: "hr" as const,
                  accent: "#3b82c4",
                  tint: "transparent",
                },
                {
                  label: "Cancellations",
                  icon: "close-circle-outline",
                  hint: `${cancellations.length} awaiting review`,
                  target: "cancellations" as const,
                  accent: "#dd675d",
                  tint: "#fff0ef",
                },
                {
                  label: "Finances",
                  icon: "cash-outline",
                  hint: "",
                  target: "finances" as const,
                  accent: "#2d9d72",
                  tint: "#edf9f2",
                },
              ].map((item) => (
                <Pressable
                  key={item.label}
                  style={[
                    styles.quickCard,
                    item.label === "Performances"
                      ? styles.quickCardWide
                      : item.label === "HR"
                        ? styles.quickCardCompact
                        : item.label === "Cancellations"
                          ? styles.quickCardCancellation
                          : item.label === "Finances"
                            ? styles.quickCardFinance
                        : null,
                    {
                      backgroundColor: themeMode === "light" ? item.tint : `${item.accent}18`,
                      borderColor: item.accent,
                      ...themedDepth,
                    },
                  ]}
                  onPress={() => {
                    setScreen(item.target);
                    if (item.target === "hr") void loadHrReport();
                  }}
                >
                  <LinearGradient
                    pointerEvents="none"
                    colors={[`${item.accent}24`, `${item.accent}00`]}
                    style={styles.quickCardGlow}
                  />
                  <Animated.View
                    style={[
                      styles.quickIcon,
                      {
                        backgroundColor:
                          themeMode === "light" ? `${item.accent}18` : "rgba(216,169,40,0.12)",
                        borderRadius: 16,
                        padding: 7,
                        borderColor: `${item.accent}66`,
                        transform: [
                          {
                            scale: bootPulse.interpolate({
                              inputRange: [0, 1],
                              outputRange: [0.96, 1.04],
                            }),
                          },
                          { perspective: 500 },
                          {
                            rotateY: bootPulse.interpolate({
                              inputRange: [0, 1],
                              outputRange: ["-2deg", "2deg"],
                            }),
                          },
                        ],
                      },
                    ]}
                  >
                    <Ionicons
                      name={item.icon as any}
                      size={28}
                      color={item.accent}
                    />
                  </Animated.View>
                  <View style={styles.quickCopy}>
                    <Text style={[styles.quickLabel, item.label === "HR" && styles.quickLabelLarge, { color: palette.text }]}> 
                      {item.label}
                    </Text>
                    {item.hint ? (
                      <Text style={[styles.quickHint, { color: palette.muted }]}>
                        {item.hint}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={[styles.quickArrow, { color: item.accent }]}> 
                    ›
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.messageDock}>
              <Pressable
                accessibilityLabel="Open messages"
                onPress={() => setScreen("messages")}
                style={[
                  styles.messageIconStage,
                  {
                    backgroundColor:
                      themeMode === "light" ? "#fff0df" : "#2b2110",
                    borderColor: palette.gold,
                    shadowColor: palette.gold,
                  },
                ]}
              >
                <View style={styles.messageIconBackplate} />
                <Ionicons name="chatbubbles" size={52} color={palette.gold} />
                <View
                  style={[
                    styles.messageIconBadge,
                    { backgroundColor: palette.gold },
                  ]}
                >
                  <Ionicons name="sparkles" size={12} color="#fffaf0" />
                </View>
              </Pressable>
            </View>
          </>
        )}
        {screen === "banks" && (
          <>
            <View style={styles.bankPageHeading}>
              <Pressable
                style={styles.reportBack}
                accessibilityLabel="Back home"
                onPress={() => setScreen("home")}
              >
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <Text style={[styles.pageTitle, { color: palette.text }]}>Banks</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Show cash payments" onPress={() => void openCashPayments()} style={[styles.card, styles.reportCard, themedCard, styles.bankCashSection, { backgroundColor: `${pageAccent}0A`, borderColor: `${pageAccent}55` }]}> 
              <View style={styles.bankCashSummary}>
                <Text style={[styles.bankCashLabel, { color: palette.muted }]}>Cash</Text>
                <Text style={[styles.bankCashValue, { color: pageAccent }]}>{formatCurrency(cashBankTotal)}</Text>
                <Ionicons name="chevron-forward" size={22} color={pageAccent} />
              </View>
            </Pressable>
            <View style={styles.bankTransferTotalsViewport}>
              <Animated.View
                style={[styles.bankTransferTotalsTrack, { transform: [{ translateX: bankTotalsMarquee }] }]}
              >
                <View
                  style={styles.bankTransferTotalsTextRow}
                  onLayout={(event) => setBankTotalsTrackWidth(event.nativeEvent.layout.width)}
                >
                  {bankTransferTotals.map(({ method, amount }) => (
                    <Text key={`primary-${method}`} style={[styles.bankTransferTotalText, { color: paymentMethodColor(method, pageAccent) }]}>
                      {method} - {formatCurrency(amount)}
                    </Text>
                  ))}
                </View>
                {Array.from({ length: bankMarqueeIconCount }).map((_, index) => (
                  <Ionicons
                    key={`marquee-cash-${index}`}
                    name="cash-outline"
                    size={bankMarqueeIconSize}
                    color={pageAccent}
                    style={styles.bankTransferMarqueeSeparator}
                  />
                ))}
                <View style={styles.bankTransferTotalsTextRow}>
                  {bankTransferTotals.map(({ method, amount }) => (
                    <Text key={`repeat-${method}`} style={[styles.bankTransferTotalText, { color: paymentMethodColor(method, pageAccent) }]}>
                      {method} - {formatCurrency(amount)}
                    </Text>
                  ))}
                </View>
              </Animated.View>
            </View>
            <View style={[styles.card, styles.reportCard, themedCard, styles.bankTransfersSection, { backgroundColor: `${pageAccent}08`, borderColor: `${pageAccent}55` }]}>
              <View style={styles.bankTransfersHeader}>
                <ScrollView style={styles.bankMethodFilterRail} horizontal showsHorizontalScrollIndicator={false} removeClippedSubviews={false} contentContainerStyle={styles.bankMethodFilters}>
                  {bankFilterMethods.map((method) => {
                    const icon = paymentMethodIcon(method);
                    const methodColor = paymentMethodColor(method, pageAccent);
                    return bankMethodFilter === method ? (
                      <Animated.View key={method} style={[styles.bankMethodFloat, styles.bankMethodFloatActive, { transform: [{ scale: bankFilterPulse }, { translateY: bankFilterPulse.interpolate({ inputRange: [1, 1.2], outputRange: [0, -8] }) }, { perspective: 500 }, { rotateY: bankFilterPulse.interpolate({ inputRange: [1, 1.2], outputRange: ["0deg", "8deg"] }) }] }]}> 
                        <Pressable
                          accessibilityLabel={`Filter transfers by ${method}`}
                          style={[styles.bankMethodFilter, { backgroundColor: themeMode === "light" ? "rgba(255,255,255,0.48)" : palette.surface, borderColor: themeMode === "light" ? "rgba(118,107,89,0.28)" : palette.border }, bankMethodFilter === method && { borderColor: methodColor, backgroundColor: `${methodColor}18` }]}
                          onPress={() => selectBankMethod(method)}
                        >
                          {icon.image ? (
                            <Image source={icon.image} style={styles.bankMethodFilterImage} resizeMode="contain" />
                          ) : (
                            <Ionicons name={icon.name || "swap-horizontal-outline"} size={18} color={methodColor} />
                          )}
                        </Pressable>
                      </Animated.View>
                      ) : (
                        <View key={method} style={styles.bankMethodFloat}>
                          <Pressable
                            accessibilityLabel={`Filter transfers by ${method}`}
                            style={[styles.bankMethodFilter, { backgroundColor: themeMode === "light" ? "rgba(255,255,255,0.48)" : palette.surface, borderColor: themeMode === "light" ? "rgba(118,107,89,0.28)" : palette.border }]}
                            onPress={() => selectBankMethod(method)}
                          >
                            {icon.image ? (
                              <Image source={icon.image} style={styles.bankMethodFilterImage} resizeMode="contain" />
                            ) : (
                              <Ionicons name={icon.name || "swap-horizontal-outline"} size={18} color={methodColor} />
                            )}
                          </Pressable>
                        </View>
                      );
                  })}
                </ScrollView>
              </View>
              {Boolean(bankMethodFilter) && (
                <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: `${pageAccent}30`, paddingTop: 8 }}>
                  <Text style={[styles.bankGroupTitle, { color: paymentMethodColor(bankMethodFilter, pageAccent) }]}>{bankMethodFilter} · last 7 days</Text>
                  {paymentHistoryLoading && <Text style={[styles.cardText, { color: palette.muted }]}>Loading payment history…</Text>}
                  {!paymentHistoryLoading && paymentHistoryDays.map((day: any) => (
                    <Pressable key={day.dayKey} onPress={() => setSelectedPaymentDay(day.dayKey)} style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${pageAccent}40`, borderLeftColor: paymentMethodColor(bankMethodFilter, pageAccent), backgroundColor: `${paymentMethodColor(bankMethodFilter, pageAccent)}0D` }]} accessibilityLabel={`Open ${bankMethodFilter} payments for ${formatSessionDate(`${day.dayKey}T12:00:00`)}`}>
                      <View style={styles.bankRowCopy}><Text style={[styles.bankMethodPrimary, { color: paymentMethodColor(bankMethodFilter, pageAccent) }]}>{formatSessionDate(`${day.dayKey}T12:00:00`)}</Text><Text style={[styles.bankDetailText, { color: palette.muted }]}>{day.payments.length} payments</Text></View>
                      <View style={styles.bankActions}><Text style={[styles.bankAmount, { color: palette.text }]}>{formatCurrency(day.total)}</Text><Ionicons name="chevron-forward" size={20} color={pageAccent} /></View>
                    </Pressable>
                  ))}
                  {!paymentHistoryLoading && !paymentHistoryDays.length && <Text style={[styles.cardText, { color: palette.muted }]}>No payments recorded in the last 7 days.</Text>}
                </View>
              )}
              {!bankMethodFilter && !bankSessionId ? (
                <Text style={[styles.cardText, themedCardText]}>No POS session is available.</Text>
              ) : !bankMethodFilter ? (
                <ScrollView style={styles.bankList} nestedScrollEnabled>
                  {bankPaymentGroups.map(([method, payments]) => (
                    <View key={method} style={styles.bankPaymentGroup}>
                      <Text style={[styles.bankGroupTitle, { color: paymentMethodColor(method, pageAccent) }]}>{method}</Text>
                      {payments.map((payment: any) => {
                    const paymentStatuses = (payment.payments || [payment]).map((item: any) => String(item.bank_reconciliation_status || "pending").toLowerCase());
                    const verified = paymentStatuses.length > 0 && paymentStatuses.every((status: string) => status === "received");
                    const notReceived = paymentStatuses.some((status: string) => status === "not_received");
                    const primaryPaymentId = Number(payment.payment_ids?.[0] || payment.id);
                    const actionablePaymentIds = (payment.payments || [payment])
                      .filter((item: any) => String(item.bank_reconciliation_status || "pending").toLowerCase() !== "received")
                      .map((item: any) => Number(item.id));
                    const busy = bankBusyId === primaryPaymentId;
                    const methodColor = paymentMethodColor(payment.method, pageAccent);
                    return (
                      <View key={String(payment.payment_event_id || payment.id)} style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${pageAccent}40`, borderLeftColor: methodColor, backgroundColor: `${methodColor}0D` }]}> 
                        <View style={styles.bankRowCopy}>
                          <Text style={[styles.bankMethodPrimary, { color: methodColor }]}>{canonicalPaymentMethod(payment.method) || "Unknown"}</Text>
                          <View style={styles.bankRowTitle}>
                            <Text style={[styles.bankDetailText, { color: palette.muted }]}>Table {payment.table_name || payment.table_number || "Walk-in"}</Text>
                            <Text style={[styles.bankDetailText, { color: palette.muted }]}>Order #{payment.order_ticket || payment.order_id}</Text>
                          </View>
                          <View style={styles.bankRowDetails}>
                            <Text style={[styles.bankDetailText, { color: palette.muted }]}>{payment.waiter_name || "Unassigned"}</Text>
                            <Text style={[styles.bankDetailText, { color: palette.muted }]}>{formatPaymentTime(payment.created_at)}</Text>
                            <Text style={[styles.bankAmount, { color: palette.text }]}>{formatCurrency(payment.received_amount ?? payment.amount)}</Text>
                            <Text style={[styles.bankDetailText, { color: palette.muted }]}>Sale {formatCurrency(payment.amount)} · Tip {formatCurrency(payment.tip_amount || 0)}</Text>
                          </View>
                        </View>
                        <View style={styles.bankActions}>
                          {!verified && !notReceived && (
                            <Pressable
                              style={[styles.bankNotReceived, { borderColor: "#dd675d" }]}
                              disabled={busy}
                              onPress={() => void reconcileBank(actionablePaymentIds, "not-received")}
                              accessibilityLabel="Mark payment not received"
                            >
                              <Ionicons name="close-circle-outline" size={20} color="#dd675d" />
                            </Pressable>
                          )}
                          <Pressable
                            accessibilityLabel="Mark payment received"
                            style={[styles.bankCheckButton, { borderColor: verified ? "#2d9d72" : pageAccent }]}
                            disabled={verified || notReceived || busy}
                            onPress={() => void reconcileBank(actionablePaymentIds, "verify")}
                          >
                            <Animated.View style={{ transform: [{ scale: bankAnimatingId === primaryPaymentId ? bankCheckPulse : 1 }] }}>
                              <Ionicons name={verified ? "checkbox" : "square-outline"} size={24} color={verified ? "#2d9d72" : pageAccent} />
                            </Animated.View>
                          </Pressable>
                        </View>
                      </View>
                    );
                      })}
                    </View>
                  ))}
                  {!bankPaymentEvents.length && (
                    <Text style={[styles.cardText, themedCardText]}>No payments recorded for this register.</Text>
                  )}
                </ScrollView>
              ) : null}
            </View>
          </>
        )}
        {screen === "orders" && (
          <>
            <Text style={[styles.cardText, { color: palette.muted, marginTop: 3, marginBottom: 5 }]}>Last seven days · newest first</Text>
            <ScrollView style={styles.bankList} nestedScrollEnabled>
              {lastSevenOrdersRows.map((day) => (
                <Pressable
                  key={day.dayKey}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${day.orders.length} orders for ${formatSessionDate(`${day.dayKey}T12:00:00`)}`}
                  onPress={() => { setSelectedOrder(null); setSelectedOrderDay(day.dayKey); }}
                  style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${pageAccent}40`, borderLeftColor: pageAccent, backgroundColor: `${pageAccent}0D` }]}
                >
                  <View style={styles.bankRowCopy}>
                    <Text style={[styles.bankMethodPrimary, { color: pageAccent }]}>{formatSessionDate(`${day.dayKey}T12:00:00`)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted }]}>{day.orders.length} orders</Text>
                  </View>
                  <View style={styles.bankActions}>
                    <Text style={[styles.bankAmount, { color: palette.text }]}>{formatCurrency(day.revenue)}</Text>
                    <Ionicons name="chevron-forward" size={20} color={pageAccent} />
                  </View>
                </Pressable>
              ))}
              {!lastSevenOrdersRows.some((day) => day.orders.length > 0) && (
                <Text style={[styles.cardText, themedCardText, { paddingVertical: 20 }]}>No orders recorded in the last seven days.</Text>
              )}
            </ScrollView>
          </>
        )}
        {screen === "reports" && !session && (
          <View style={[styles.card, styles.reportCard, themedCard]}>
            <Text style={[styles.cardTitle, themedCardTitle]}>Register is closed</Text>
            <Text style={[styles.cardText, themedCardText]}>
              Open a register to view live reports.
            </Text>
          </View>
        )}
        {screen === "reports" && session && (
          <>
            <View style={[styles.card, styles.reportCard, themedCard]}>
              <Text style={[styles.cardTitle, themedCardTitle]}>Menu ranking</Text>
              <View style={styles.sortButtons}>
                <Pressable
                  style={[
                    styles.sortButton,
                    themedToggle,
                    reportSort === "items" && styles.sortButtonActive,
                    reportSort === "items" && themedToggleActive,
                  ]}
                  onPress={() => setReportSort("items")}
                >
                  <Text
                    style={[
                      styles.sortText,
                      reportSort === "items" && styles.sortTextActive,
                    ]}
                  >
                    Items sold
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.sortButton,
                    themedToggle,
                    reportSort === "revenue" && styles.sortButtonActive,
                    reportSort === "revenue" && themedToggleActive,
                  ]}
                  onPress={() => setReportSort("revenue")}
                >
                  <Text
                    style={[
                      styles.sortText,
                      reportSort === "revenue" && styles.sortTextActive,
                    ]}
                  >
                    Revenue
                  </Text>
                </Pressable>
              </View>
              {rankedItems.slice(0, 3).map((item: any, index: number) => (
                <Pressable
                  key={item.name}
                  style={[
                    styles.rankRow,
                    selectedItem?.name === item.name && styles.selectedRow,
                  ]}
                  onPress={() =>
                    setSelectedItem(
                      selectedItem?.name === item.name ? null : item,
                    )
                  }
                >
                  <Ionicons
                    name="trophy"
                    size={28}
                    color={
                      index === 0
                        ? "#e1b23a"
                        : index === 1
                          ? "#b9c2cf"
                          : "#bd7d4a"
                    }
                  />
                  <View style={styles.rankCopy}>
                    <Text style={[styles.rankNumber, { color: palette.gold }]}>
                      #{index + 1}
                    </Text>
                    <Text style={[styles.orderName, { color: palette.text }]}>
                      {item.name}
                    </Text>
                    <Text style={[styles.orderMeta, { color: palette.muted }]}>
                      {item.qty} sold · {formatCurrency(item.revenue)}
                    </Text>
                  </View>
                </Pressable>
              ))}
              <ScrollView style={styles.rankedList} nestedScrollEnabled>
                {rankedItems.slice(3).map((item: any, index: number) => (
                  <Pressable
                    key={item.name}
                    style={styles.rankRow}
                    onPress={() =>
                      setSelectedItem(
                        selectedItem?.name === item.name ? null : item,
                      )
                    }
                  >
                    <Ionicons
                      name={
                        index === 0
                          ? "ribbon-outline"
                          : index === 1
                            ? "medal-outline"
                            : "list-outline"
                      }
                      size={24}
                      color={palette.gold}
                    />
                    <View style={styles.rankCopy}>
                      <Text
                        style={[styles.rankNumber, { color: palette.muted }]}
                      >
                        #{index + 4}
                      </Text>
                      <Text style={[styles.orderName, { color: palette.text }]}>
                        {item.name}
                      </Text>
                      <Text
                        style={[styles.orderMeta, { color: palette.muted }]}
                      >
                        {item.qty} sold · {formatCurrency(item.revenue)}
                      </Text>
                    </View>
                  </Pressable>
                ))}
                {rankedItems.length <= 3 && (
                  <Text style={[styles.cardText, themedCardText]}>
                    No lower-ranked items in this report.
                  </Text>
                )}
              </ScrollView>
              {!rankedItems.length && (
                <Text style={[styles.cardText, themedCardText]}>No item sales yet.</Text>
              )}
            </View>
            <View style={[styles.card, themedCard]}>
              <Text style={[styles.cardTitle, themedCardTitle]}>Waiter totals</Text>
              {(report?.waiter_totals || []).slice(0, 5).map((waiter: any) => (
                <View key={waiter.name} style={styles.orderRow}>
                  <Text style={[styles.orderName, { color: palette.text }]}>{waiter.name}</Text>
                  <Text style={[styles.orderMeta, { color: palette.muted }]}>
                    {waiter.orders} orders ·{" "}
                    {formatCurrency(waiter.revenue)}
                  </Text>
                </View>
              ))}
              {!report?.waiter_totals?.length && (
                <Text style={[styles.cardText, themedCardText]}>No waiter sales yet.</Text>
              )}
            </View>
          </>
        )}
        {screen === "waiters" && (
          <View style={[styles.card, styles.reportCard, themedCard, { backgroundColor: accentSurface("#7d5bc6", "#f4efff"), borderColor: "#7d5bc6", shadowColor: "#7d5bc6" }]}>
            <Text style={[styles.cardTitle, themedCardTitle]}>Waiter performance</Text>
            <View style={styles.sortButtons}>
              <Pressable
                style={[
                  styles.sortButton,
                  themedToggle,
                  waiterSort === "orders" && styles.sortButtonActive,
                  waiterSort === "orders" && themedToggleActive,
                ]}
                onPress={() => setWaiterSort("orders")}
              >
                <Text
                  style={[
                    styles.sortText,
                    waiterSort === "orders" && styles.sortTextActive,
                  ]}
                >
                  Orders served
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.sortButton,
                  themedToggle,
                  waiterSort === "revenue" && styles.sortButtonActive,
                  waiterSort === "revenue" && themedToggleActive,
                ]}
                onPress={() => setWaiterSort("revenue")}
              >
                <Text
                  style={[
                    styles.sortText,
                    waiterSort === "revenue" && styles.sortTextActive,
                  ]}
                >
                  Revenue
                </Text>
              </Pressable>
            </View>
            {rankedWaiters.map((waiter: any, index: number) => (
              <Pressable
                key={waiter.name}
                style={styles.rankRow}
                onPress={() => setSelectedWaiter(waiter)}
              >
                <Ionicons
                  name={index < 3 ? "medal-outline" : "person-outline"}
                  size={25}
                  color={
                    index === 0
                      ? "#e1b23a"
                      : index === 1
                        ? "#b9c2cf"
                        : index === 2
                          ? "#bd7d4a"
                          : palette.gold
                  }
                />
                <View style={styles.rankCopy}>
                  <Text style={[styles.rankNumber, { color: palette.gold }]}>
                    #{index + 1}
                  </Text>
                  <Text style={[styles.orderName, { color: palette.text }]}>
                    {waiter.name}
                  </Text>
                  <Text style={[styles.orderMeta, { color: palette.muted }]}>
                    {waiter.orders || 0} orders ·{" "}
                    {formatCurrency(waiter.revenue)} · Tap for
                    details
                  </Text>
                </View>
              </Pressable>
            ))}
            {!rankedWaiters.length && (
              <Text style={[styles.cardText, themedCardText]}>
                No waiter activity recorded for this period.
              </Text>
            )}
          </View>
        )}
        {screen === "finances" && (
          <View style={[styles.card, styles.reportCard, themedCard, styles.financePageCard]}>
            <View style={styles.financeLayout}>
                <View style={[styles.financeSalesWide, themedInset]}>
                <Text style={[styles.financeLabel, { color: palette.muted }]}>Sales</Text>
                <Text style={[styles.financeValue, { color: palette.text }]}>
                  {formatCurrency(financeReport?.summary?.revenue)}
                </Text>
              </View>
              <View style={styles.financeStack}>
                <View style={[styles.financeTile, themedInset]}>
                  <Text style={[styles.financeLabel, { color: palette.muted }]}>Tickets</Text>
                  <Text style={[styles.financeValue, { color: palette.text }]}>
                    {String(financeReport?.summary?.total_tickets || 0)}
                  </Text>
                </View>
                <View style={[styles.financeTile, themedInset]}>
                  <Text style={[styles.financeLabel, { color: palette.muted }]}>Unpaid</Text>
                  <Text style={[styles.financeValue, { color: palette.text }]}>
                    {formatCurrency(financeReport?.unpaid_total)}
                  </Text>
                </View>
              </View>
            </View>
            <Text style={[styles.sectionLabel, { color: palette.gold }]}>Payment methods</Text>
            {Object.entries(financeReport?.payment_method_totals || {}).map(
              ([method, amount]) => (
                <View key={method} style={[styles.orderRow, styles.financeMethodRow, { borderBottomColor: `${pageAccent}35` }]}>
                  <Text style={[styles.orderName, { color: paymentMethodColor(method, pageAccent) }]}>{method}</Text>
                  <Text style={[styles.orderMeta, { color: palette.text }]}>
                    {formatCurrency(amount)}
                  </Text>
                </View>
              ),
            )}
            {!Object.keys(financeReport?.payment_method_totals || {})
              .length && (
              <Text style={[styles.cardText, themedCardText]}>
                No payments recorded for this period.
              </Text>
            )}
          </View>
        )}
        {screen === "salesDetails" && (
          <View style={[styles.card, styles.reportCard, themedCard, styles.financePageCard, styles.salesDetailsRowsContainer]}>
            <View style={[styles.salesDatePickerRow, { backgroundColor: neutralRowSurface, borderColor: `${pageAccent}55` }]}>
              <Ionicons name="calendar-outline" size={25} color={pageAccent} />
              <Pressable style={styles.salesDatePickerCopy} onPress={() => setDatePicker("from")}>
                <Text style={[styles.salesDatePickerLabel, { color: palette.muted }]}>Start date</Text>
                <Text style={[styles.salesDatePickerValue, { color: palette.text }]}>{formatSessionDate(`${dateKey(salesFrom)}T12:00:00`)}</Text>
              </Pressable>
              <Pressable style={styles.salesDatePickerCopy} onPress={() => setDatePicker("to")}>
                <Text style={[styles.salesDatePickerLabel, { color: palette.muted }]}>End date</Text>
                <Text style={[styles.salesDatePickerValue, { color: palette.text }]}>{formatSessionDate(`${dateKey(salesTo)}T12:00:00`)}</Text>
              </Pressable>
              <Pressable style={[styles.salesPickDatesButton, { backgroundColor: pageAccent }]} onPress={() => void loadSelectedSalesDetails()}>
                <Text style={styles.salesPickDatesText}>PICK</Text>
              </Pressable>
            </View>
            <View style={styles.dailySalesRows}>
      {lastSevenSalesRows.map((day) => (
                <Pressable key={day.dayKey} style={[styles.sessionReportRow, { borderBottomColor: `${pageAccent}45`, borderLeftColor: pageAccent, backgroundColor: neutralRowSurface }]} onPress={() => setSelectedSalesDay(day.dayKey)}>
                  <View style={styles.sessionReportCopy}>
                    <Text style={[styles.orderName, { color: palette.text }]}>Daily sales</Text>
                    <Text style={[styles.orderMeta, { color: palette.muted }]}>{formatCurrency(day.revenue)} total sales</Text>
                  </View>
                  <Text style={[styles.sessionReportDate, { color: palette.muted }]}>{formatSessionDate(`${day.dayKey}T12:00:00`)}</Text>
                  <Ionicons name="download-outline" size={22} color={pageAccent} accessibilityLabel={`Download PDF for ${day.dayKey}`} />
                </Pressable>
              ))}
            </View>
          </View>
        )}
        {screen === "sessions" && (
          <>
            <View style={styles.bankPageHeading}>
              <Pressable style={styles.reportBack} accessibilityLabel="Back home" onPress={() => setScreen("home")}>
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <Text style={[styles.pageTitle, { color: palette.text }]}>Sessions</Text>
            </View>
            <View style={[styles.card, styles.reportCard, themedCard, styles.financePageCard, styles.sessionRowsContainer]}>
              {sessions.slice(0, 7).map((item: any, index: number) => {
                const report = posSessionReports[String(item.id)] || (String(item.id) === String(session?.id) ? sessionReport : null);
                const fallbackName = `MEEKAS POS ${String(Math.max(1, sessions.length - index)).padStart(4, "0")}`;
                return (
                  <Pressable key={String(item.id)} style={[styles.sessionReportRow, { borderBottomColor: `${pageAccent}45`, borderLeftColor: pageAccent, backgroundColor: neutralRowSurface }]} onPress={() => setSelectedPosSession(item)}>
                    <View style={styles.sessionReportCopy}>
                      <Text style={[styles.orderName, { color: palette.text }]}>{item.display_name || fallbackName}</Text>
                      <Text style={[styles.orderMeta, { color: palette.muted }]}>{formatCurrency(report?.summary?.revenue)} total sales</Text>
                    </View>
                    <Text style={[styles.sessionReportDate, { color: palette.muted }]}>{formatSessionDate(item.created_at || item.opened_at)}</Text>
                    <Ionicons name="download-outline" size={22} color={pageAccent} accessibilityLabel={`Download PDF for ${item.id}`} />
                  </Pressable>
                );
              })}
              {!sessions.length && <Text style={[styles.cardText, themedCardText]}>No POS sessions available.</Text>}
            </View>
          </>
        )}
        {screen === "foodBeverages" && (
          <>
            <View style={styles.bankPageHeading}>
              <Pressable style={styles.reportBack} accessibilityLabel="Back home" onPress={() => setScreen("home")}>
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <Text style={[styles.pageTitle, { color: palette.text }]}>Food &amp; Beverages</Text>
            </View>
            <View style={[styles.card, styles.reportCard, themedCard, styles.financePageCard]}>
              <Text style={[styles.title, { color: palette.text, textAlign: "center" }]}>Coming soon</Text>
            </View>
          </>
        )}
        {screen === "inventory" && (
          <>
            <View style={styles.bankPageHeading}>
              <Pressable style={styles.reportBack} accessibilityLabel="Back home" onPress={() => setScreen("home")}>
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <Text style={[styles.pageTitle, { color: palette.text }]}>Inventory</Text>
            </View>
            <View style={[styles.card, styles.reportCard, themedCard, styles.financePageCard]}>
              <Text style={[styles.title, { color: palette.text, textAlign: "center" }]}>Coming soon</Text>
            </View>
          </>
        )}
        {screen === "hr" && (
          <>
            <View style={[styles.pageHeader, themedPageHeader]}>
              <Pressable
                style={styles.reportBack}
                accessibilityLabel="Back home"
                onPress={() => setScreen("home")}
              >
                <Ionicons name="arrow-back" size={23} color={pageAccent} />
              </Pressable>
              <Text style={[styles.pageTitle, { color: palette.text }]}>
                HR
              </Text>
              <View style={styles.hrPeriodButtons}>
                {(["daily", "weekly", "monthly"] as const).map((period) => (
                  <Pressable
                    key={period}
                    style={[
                      styles.periodButton,
                      themedToggle,
                      hrPeriod === period && styles.sortButtonActive,
                      hrPeriod === period && themedToggleActive,
                    ]}
                    onPress={() => void changeHrPeriod(period)}
                  >
                    <Text
                      style={[
                        styles.periodText,
                        hrPeriod === period && styles.sortTextActive,
                      ]}
                    >
                      {period}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  style={styles.hrRefreshButton}
                  accessibilityLabel="Refresh attendance"
                  onPress={() => void loadHrReport()}
                >
                  <Ionicons name="refresh" size={18} color={palette.gold} />
                </Pressable>
              </View>
            </View>
            <View style={[styles.card, styles.reportCard, styles.hrAttendanceCard, styles.salesDetailsRowsContainer, themedCard]}>
              <View style={styles.hrHeader}>
                <View>
                  <Text style={[styles.cardTitle, { color: palette.text }]}>
                    Attendance
                  </Text>
                  <Text style={[styles.cardText, { color: palette.muted }]}>
                    {hrReport?.business_date || dateKey(hrDate)}
                  </Text>
                </View>
                <Pressable
                  style={styles.dateField}
                  onPress={() => setDatePicker("hr")}
                >
                  <Text style={styles.dateLabel}>Date</Text>
                  <Text style={styles.dateValue}>{dateKey(hrDate)}</Text>
                </Pressable>
              </View>
              <View style={styles.financeGrid}>
                <Pressable style={styles.financeTile} onPress={() => setSelectedAttendanceStatus("Present")} accessibilityLabel="Show present employees">
                  <Text style={styles.financeLabel}>Present</Text>
                  <Text style={styles.financeValue}>
                    {Number(hrReport?.summary?.present_count || 0)}
                  </Text>
                </Pressable>
                <Pressable style={styles.financeTile} onPress={() => setSelectedAttendanceStatus("Absent")} accessibilityLabel="Show absent employees">
                  <Text style={styles.financeLabel}>Absent</Text>
                  <Text style={styles.financeValue}>
                    {Number(hrReport?.summary?.absent_count || 0)}
                  </Text>
                </Pressable>
              </View>
              {hrReport?.records?.length ? (
                <ScrollView style={styles.hrAttendanceList} nestedScrollEnabled>
                  {hrReport.records.map((employee: any) => (
                    <View
                      key={String(employee.employee_id)}
                      style={[styles.orderRow, styles.hrEmployeeRow, styles.sessionReportRow, { borderBottomColor: "rgba(201,149,16,0.30)", borderLeftColor: pageAccent, backgroundColor: "transparent" }]}
                    >
                      <View style={styles.employeeIdentity}>
                        {employee.employee_name === "Bereket Andarge" ? (
                          <Image
                            source={require("./assets/bereket-andarge.png")}
                            style={styles.employeePhoto}
                          />
                        ) : employee.employee_name === "Mihret Jembere" ? (
                          <Image
                            source={require("./assets/mihret-jembere.png")}
                            style={styles.employeePhoto}
                          />
                        ) : String(employee.employee_name || "").toLowerCase().startsWith("sara") ? (
                          <Image
                            source={require("./assets/sara-waiter.png")}
                            style={styles.employeePhoto}
                          />
                        ) : String(employee.employee_name || "").toLowerCase().startsWith("danait") ? (
                          <Image
                            source={require("./assets/danait-waiter.png")}
                            style={styles.employeePhoto}
                          />
                        ) : /tirhas|tirahs/.test(String(employee.employee_name || "").toLowerCase()) ? (
                          <Image
                            source={require("./assets/tirhas-waiter.png")}
                            style={styles.employeePhoto}
                          />
                        ) : String(employee.employee_name || "").toLowerCase().startsWith("mulusaw") ? (
                          <Image
                            source={require("./assets/mulusaw-employee.png")}
                            style={styles.employeePhoto}
                          />
                        ) : String(employee.employee_name || "").toLowerCase().startsWith("frehiwot") || String(employee.employee_name || "").toLowerCase().startsWith("frehiywot") ? (
                          <Image
                            source={require("./assets/frehiwot-waiter.png")}
                            style={styles.employeePhoto}
                          />
                        ) : String(employee.employee_name || "").toLowerCase().startsWith("mahlet") ? (
                          <Image
                            source={require("./assets/mahlet-waiter.png")}
                            style={styles.employeePhoto}
                          />
                        ) : /kidst|kidist/.test(String(employee.employee_name || "").toLowerCase()) && String(employee.employee_name || "").toLowerCase().includes("shiferaw") ? (
                          <Image
                            source={require("./assets/kidst-employee.png")}
                            style={styles.employeePhoto}
                          />
                        ) : (
                          <View
                            style={[
                              styles.employeePhoto,
                              styles.employeePlaceholder,
                            ]}
                          >
                            <Ionicons
                              name="person-outline"
                              size={30}
                              color={palette.gold}
                            />
                          </View>
                        )}
                        <View style={styles.employeeDetails}>
                          <Text
                            style={[styles.orderName, { color: palette.text }]}
                          >
                            {employee.employee_name || employee.employee_id}
                          </Text>
                          <Text
                            style={[styles.orderMeta, { color: palette.muted }]}
                          >
                            {employee.position ||
                              employee.department ||
                              "Employee"}
                            {employee.clock_in_at
                              ? ` · In ${employee.clock_in_at}`
                              : ""}
                          </Text>
                          <Text
                            style={[
                              styles.employeeStatus,
                              {
                                color:
                                  employee.status === "Present"
                                    ? "#18b981"
                                    : employee.status === "Late"
                                      ? "#d88a12"
                                      : employee.status === "Day off"
                                        ? "#7b8794"
                                    : employee.status === "Leave allowed"
                                      ? "#e1b23a"
                                      : "#e05252",
                              },
                            ]}
                          >
                            {employee.status || "Absent"}
                          </Text>
                        </View>
                      </View>
                      <View
                        style={[
                          styles.attendanceDot,
                          {
                            backgroundColor:
                              employee.status === "Present"
                                ? "#18b981"
                                : employee.status === "Late"
                                  ? "#d88a12"
                                  : employee.status === "Day off"
                                    ? "#7b8794"
                                : employee.status === "Leave allowed"
                                  ? "#e1b23a"
                                  : "#e05252",
                          },
                        ]}
                      />
                    </View>
                  ))}
                </ScrollView>
              ) : (
                <Text style={[styles.cardText, { color: palette.muted }]}>
                  No attendance records available for this date.
                </Text>
              )}
            </View>
          </>
        )}
        {screen === "cancellations" && (
          <View style={[styles.card, themedCard]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 14 }}>
              {cancellationDay && <Pressable onPress={() => cancellationSession ? setCancellationSession(null) : setCancellationDay(null)} style={{ padding: 6 }}><Ionicons name="arrow-back" size={22} color={palette.gold} /></Pressable>}
              <Text style={[styles.cardTitle, themedCardTitle]}>{cancellationSession ? "Requests" : cancellationDay ? "POS sessions" : "Cancellations"}</Text>
              {cancellationDay && !cancellationSession && <Text style={[styles.orderMeta, { color: palette.muted }]}>{cancellationDayLabel(cancellationDay)}</Text>}
            </View>
            {!cancellationDay && cancellationDays.map((day) => (
              <Pressable key={day.key} onPress={() => { setCancellationDay(day.key); setCancellationSession(null); }} style={[styles.orderRow, { backgroundColor: palette.surface, borderColor: palette.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}>
                <View><Text style={[styles.orderName, { color: palette.text }]}>{cancellationDayLabel(day.key)}</Text><Text style={[styles.orderMeta, { color: palette.muted }]}>{day.count} request{day.count === 1 ? "" : "s"}</Text></View>
                <Ionicons name="chevron-forward" size={20} color={palette.gold} />
              </Pressable>
            ))}
            {cancellationDay && !cancellationSession && cancellationSessions.map((item: any) => (
              <Pressable key={item.id} onPress={() => setCancellationSession(item.id)} style={[styles.orderRow, { backgroundColor: palette.surface, borderColor: palette.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}>
                <View><Text style={[styles.orderName, { color: palette.text }]}>{item.label}</Text><Text style={[styles.orderMeta, { color: palette.muted }]}>{item.count} item request{item.count === 1 ? "" : "s"}</Text></View>
                <Ionicons name="chevron-forward" size={20} color={palette.gold} />
              </Pressable>
            ))}
            {cancellationSession && selectedSessionRequests.map((entry: any) => {
              const order = entry.order || {};
              const item = entry.item || {};
              const requestAccent = entry.status === "pending" ? palette.gold : entry.status === "approved" ? "#37805f" : "#9b5145";
              const isPending = entry.status === "pending";
              return <View key={String(entry.id)} style={[styles.sessionReportRow, { flexDirection: "column", alignItems: "stretch", justifyContent: "flex-start", borderColor: `${requestAccent}55`, borderLeftColor: requestAccent, backgroundColor: isPending ? `${palette.gold}0C` : palette.surface }]}>
                <Pressable onPress={() => setSelectedCancellation(entry)} accessibilityRole="button" accessibilityLabel={`View cancellation request for ${item.name || "menu item"}`}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                    <View style={{ flex: 1, minWidth: 0 }}><Text style={[styles.orderName, { color: palette.text }]} numberOfLines={1}>{item.name || "Menu item"} · {item.qty || 1}×</Text><Text style={[styles.orderMeta, { color: palette.muted }]}>Ticket #{entry.ticket_number || order.session_ticket_number || entry.order_id} · Table {entry.table_name || order.table_name || entry.table_number || order.table_number || "Walk-in"}</Text><Text style={[styles.orderMeta, { color: palette.muted }]}>{entry.waiter_name || order.waiter_name || "Staff"} · {formatPaymentTime(entry.requested_at)}</Text></View>
                    <View style={{ borderRadius: 999, borderWidth: 1, borderColor: `${requestAccent}55`, backgroundColor: `${requestAccent}12`, paddingHorizontal: 9, paddingVertical: 4 }}><Text style={{ color: requestAccent, fontSize: 10, fontWeight: "900", textTransform: "uppercase" }}>{entry.status}</Text></View>
                  </View>
                  <Text style={[styles.requestReason, { color: palette.muted }]} numberOfLines={2}>{entry.reason || "No reason supplied"}</Text>
                </Pressable>
                {entry.status === "pending" && <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
                  <Pressable disabled={cancellationDecisionBusy} onPress={() => void decideCancellationRequest(entry, false)} style={{ flex: 1, minHeight: 42, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, opacity: cancellationDecisionBusy ? 0.55 : 1 }}><Text style={{ color: palette.text, fontSize: 11, fontWeight: "900" }}>DECLINE · KEEP ITEM</Text></Pressable>
                  <Pressable disabled={cancellationDecisionBusy} onPress={() => void decideCancellationRequest(entry, true)} style={{ flex: 1, minHeight: 42, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#9b5145", opacity: cancellationDecisionBusy ? 0.55 : 1 }}><Text style={{ color: "#fffaf0", fontSize: 11, fontWeight: "900" }}>{cancellationDecisionBusy ? "SAVING…" : "ACCEPT · REMOVE ITEM"}</Text></Pressable>
                </View>}
              </View>;
            })}
            {cancellationDay && !cancellationSession && !cancellationSessions.length && <Text style={[styles.cardText, themedCardText]}>No cancellation requests for this day.</Text>}
            {cancellationSession && !selectedSessionRequests.length && <Text style={[styles.cardText, themedCardText]}>No cancellation requests in this session.</Text>}
            {!cancellationHistory.length && !cancellationDay && <Text style={[styles.cardText, themedCardText]}>No item cancellation history in the last seven days.</Text>}
          </View>
        )}
      </ScrollView>
      {datePicker && (
        <DateTimePicker
          value={
            datePicker === "from"
              ? salesFrom
              : datePicker === "to"
                ? salesTo
                : hrDate
          }
          mode="date"
          onChange={(_, value) => {
            const field = datePicker;
            setDatePicker(null);
            if (value) {
              if (field === "from") setSalesFrom(value);
              else if (field === "to") {
                setSalesTo(value);
              }
              else {
                setHrDate(value);
                void loadHrReport(value);
              }
            }
          }}
        />
      )}
      <Modal
        visible={!!selectedOrderDay}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (selectedOrder) setSelectedOrder(null);
          else setSelectedOrderDay(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: pageAccent, maxHeight: "84%" }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1, minWidth: 0 }}>
                <Pressable
                  onPress={() => selectedOrder ? setSelectedOrder(null) : setSelectedOrderDay(null)}
                  accessibilityLabel={selectedOrder ? "Back to daily orders" : "Back to order days"}
                  style={{ marginRight: 10, padding: 4 }}
                >
                  <Ionicons name="arrow-back" size={24} color={pageAccent} />
                </Pressable>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.modalTitle, { color: palette.text }]} numberOfLines={1}>
                    {selectedOrder
                      ? `Order #${selectedOrder.session_ticket_number || selectedOrder.id}`
                      : selectedOrderDay ? formatSessionDate(`${selectedOrderDay}T12:00:00`) : "Orders"}
                  </Text>
                  <Text style={[styles.modalMeta, { color: palette.muted }]} numberOfLines={1}>
                    {selectedOrder
                      ? `${selectedOrder.table_name || selectedOrder.table_number || "Walk-in"} · ${String(selectedOrder.status || "").replace(/^./, (letter: string) => letter.toUpperCase())}`
                      : `${selectedOrderDayRow?.orders.length || 0} orders · newest first`}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => { setSelectedOrder(null); setSelectedOrderDay(null); }}
                accessibilityLabel="Close order details"
                hitSlop={10}
              >
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList} nestedScrollEnabled>
              {selectedOrder ? (
                <>
                  <View style={[styles.bankRowSurface, { backgroundColor: `${pageAccent}0D`, borderLeftColor: pageAccent, borderLeftWidth: 3, borderRadius: 16, padding: 14, marginBottom: 12 }]}>
                    <Text style={[styles.bankDetailText, { color: palette.muted }]}>Table · {selectedOrder.table_name || selectedOrder.table_number || "Walk-in"}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, marginTop: 4 }]}>Waiter · {selectedOrder.waiter_name || "Unassigned"}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, marginTop: 4 }]}>Placed · {formatSessionDate(selectedOrder.created_at)} · {formatPaymentTime(selectedOrder.created_at)}</Text>
                  </View>
                  <Text style={[styles.sectionLabel, { color: pageAccent, marginBottom: 4 }]}>Items</Text>
                  {(selectedOrder.items || []).map((item: any, index: number) => {
                    const lineTotal = Number(item.price || 0) * Number(item.qty || 0) * (1 - Number(item.discount || 0) / 100);
                    return (
                      <View key={`${item.line_id || item.name}-${index}`} style={[styles.bankRow, { borderBottomColor: palette.border, borderBottomWidth: 1, paddingVertical: 10 }]}>
                        <View style={styles.bankRowCopy}>
                          <Text style={[styles.orderName, { color: item.is_cancelled ? palette.muted : palette.text }]}>{item.qty}× {item.name}{item.is_cancelled ? " · Cancelled" : ""}</Text>
                        </View>
                        <Text style={[styles.bankAmount, { color: palette.text }]}>{item.is_cancelled ? "—" : formatCurrency(lineTotal)}</Text>
                      </View>
                    );
                  })}
                  <View style={[styles.bankRow, { borderBottomWidth: 0, paddingTop: 14 }]}>
                    <Text style={[styles.orderName, { color: palette.text }]}>Order total</Text>
                    <Text style={[styles.bankAmount, { color: pageAccent, fontSize: 17 }]}>{formatCurrency(calculateMobileOrderTotal(selectedOrder))}</Text>
                  </View>
                </>
              ) : (
                (selectedOrderDayRow?.orders || []).map((order: any) => {
                  const status = String(order.status || "draft").toLowerCase();
                  const statusColor = status === "completed" ? "#64748b" : status === "ready" ? "#18a878" : status === "preparing" ? "#c99510" : status === "cancelled" || status === "refunded" ? "#dd675d" : pageAccent;
                  return (
                    <Pressable
                      key={String(order.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Open order ${order.session_ticket_number || order.id}, ${order.table_name || order.table_number || "Walk-in"}`}
                      onPress={() => setSelectedOrder(order)}
                      style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${statusColor}40`, borderLeftColor: statusColor, backgroundColor: `${statusColor}0D` }]}
                    >
                      <View style={styles.bankRowCopy}>
                        <Text style={[styles.bankMethodPrimary, { color: statusColor }]}>
                          #{order.session_ticket_number || order.id} · {order.table_name || order.table_number || "Walk-in"}
                        </Text>
                        <Text style={[styles.bankDetailText, { color: palette.muted }]}>
                          {order.waiter_name || "Unassigned"} · {formatPaymentTime(order.created_at)} · {status.replace(/^./, (letter: string) => letter.toUpperCase())}
                        </Text>
                      </View>
                      <View style={styles.bankActions}>
                        <Text style={[styles.bankAmount, { color: palette.text }]}>{isMobileSaleOrder(order) ? formatCurrency(calculateMobileOrderTotal(order)) : status.replace(/^./, (letter: string) => letter.toUpperCase())}</Text>
                        <Ionicons name="chevron-forward" size={20} color={pageAccent} />
                      </View>
                    </Pressable>
                  );
                })
              )}
              {!selectedOrder && !selectedOrderDayRow?.orders.length && (
                <Text style={[styles.cardText, { color: palette.muted, paddingVertical: 18 }]}>No orders were recorded on this date.</Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedCancellation}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedCancellation(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: palette.border, maxHeight: "82%" }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { color: palette.text }]}>{selectedCancellation?.item?.name || "Menu item cancellation"}</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>Ticket #{selectedCancellation?.ticket_number || selectedCancellation?.order?.session_ticket_number || selectedCancellation?.order_id} · Table {selectedCancellation?.table_name || selectedCancellation?.order?.table_name || selectedCancellation?.table_number || selectedCancellation?.order?.table_number || "Walk-in"}</Text>
              </View>
              <Pressable onPress={() => setSelectedCancellation(null)} hitSlop={10}><Ionicons name="close" size={24} color={palette.muted} /></Pressable>
            </View>
            <ScrollView style={{ flexGrow: 0 }}>
              <Text style={[styles.orderMeta, { color: palette.muted }]}>Quantity · {selectedCancellation?.item?.qty || 1}</Text>
              <Text style={[styles.orderMeta, { color: palette.muted }]}>Requested by · {selectedCancellation?.requested_by_name || selectedCancellation?.waiter_name || selectedCancellation?.order?.waiter_name || "Staff"}</Text>
              <Text style={[styles.orderMeta, { color: palette.muted }]}>Requested · {formatPaymentTime(selectedCancellation?.requested_at)}</Text>
              <Text style={[styles.sectionLabel, { color: palette.gold }]}>Reason</Text>
              <Text style={[styles.cardText, { color: palette.text, marginTop: 6 }]}>{selectedCancellation?.reason || "No reason supplied"}</Text>
              <Text style={[styles.sectionLabel, { color: palette.gold }]}>Ticket items</Text>
              {(selectedCancellation?.order?.items || []).map((item: any, index: number) => (
                <View key={`${item.line_id || item.name}-${index}`} style={[styles.modalOrder, { borderTopColor: palette.border }]}>
                  <View style={{ borderRadius: 10, borderWidth: item.line_id === selectedCancellation?.line_id ? 1 : 0, borderColor: `${palette.gold}70`, backgroundColor: item.line_id === selectedCancellation?.line_id ? `${palette.gold}12` : "transparent", paddingHorizontal: 8, paddingVertical: 5 }}><Text style={[styles.modalItem, { color: palette.text, fontWeight: item.line_id === selectedCancellation?.line_id ? "900" : "600" }]}>{item.qty}× {item.name}{item.line_id === selectedCancellation?.line_id ? "  ·  REQUESTED ITEM" : ""}{item.is_cancelled ? "  ·  CANCELLED" : ""}</Text></View>
                </View>
              ))}
              {!!selectedCancellation?.decision_note && <Text style={[styles.orderMeta, { color: palette.muted, marginTop: 10 }]}>Decision note · {selectedCancellation.decision_note}</Text>}
            </ScrollView>
            {selectedCancellation?.status === "pending" && <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
              <Pressable disabled={cancellationDecisionBusy} onPress={() => void decideSelectedCancellation(false)} style={{ flex: 1, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, opacity: cancellationDecisionBusy ? 0.6 : 1 }}><Text style={{ color: palette.text, fontWeight: "900" }}>DECLINE · KEEP ITEM</Text></Pressable>
              <Pressable disabled={cancellationDecisionBusy} onPress={() => void decideSelectedCancellation(true)} style={{ flex: 1, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#9b5145", opacity: cancellationDecisionBusy ? 0.6 : 1 }}><Text style={{ color: "#fffaf0", fontWeight: "900" }}>{cancellationDecisionBusy ? "SAVING…" : "ACCEPT · REMOVE ITEM"}</Text></Pressable>
            </View>}
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedWaiter}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedWaiter(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.waiterModal,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: palette.text }]}>
                  {selectedWaiter?.name || "Waiter details"}
                </Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>
                  {selectedWaiter?.orders || 0} orders ·{" "}
                  {formatCurrency(selectedWaiter?.revenue)} served · {formatCurrency(selectedWaiterAverage)} average
                </Text>
              </View>
              <Pressable
                onPress={() => setSelectedWaiter(null)}
                accessibilityLabel="Close waiter details"
              >
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {selectedWaiterOrders.map((order: any) => (
                <View key={String(order.id)} style={styles.modalOrder}>
                  <Text style={[styles.orderName, { color: palette.text }]}>
                    #{order.session_ticket_number || order.id} ·{" "}
                      {order.table_name || order.table_number || "Walk-in"}
                  </Text>
                  <Text style={[styles.orderMeta, { color: palette.muted }]}>
                    {order.status} · {order.created_at || "Time unavailable"}
                    {order.payment_method ? ` · ${order.payment_method}` : ""}
                    {order.total
                      ? ` · ${formatCurrency(order.total)}`
                      : ""}
                  </Text>
                  {(order.items || []).map((item: any, index: number) => (
                    <Text
                      key={`${order.id}-${index}`}
                      style={[styles.modalItem, { color: palette.muted }]}
                    >
                      {item.qty}× {item.name} ·{" "}
                      {formatCurrency(item.price)}
                    </Text>
                  ))}
                </View>
              ))}
              {!selectedWaiterOrders.length && (
                <Text style={[styles.cardText, { color: palette.muted }]}>
                  No order details are available for this waiter.
                </Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={paymentHistoryModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => { setPaymentHistoryModalVisible(false); setSelectedPaymentDay(null); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: pageAccent }]}> 
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                <Pressable onPress={() => setPaymentHistoryModalVisible(false)} accessibilityLabel="Back to banks" style={{ marginRight: 10, padding: 4 }}>
                  <Ionicons name="arrow-back" size={24} color={pageAccent} />
                </Pressable>
                <View>
                  <Text style={[styles.modalTitle, { color: palette.text }]}>{selectedPaymentMethod || "Payments"}</Text>
                  <Text style={[styles.modalMeta, { color: palette.muted }]}>Last 7 days · newest day first</Text>
                </View>
              </View>
              <Pressable onPress={() => { setPaymentHistoryModalVisible(false); setSelectedPaymentDay(null); }} accessibilityLabel="Close payment history">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList} nestedScrollEnabled>
              {paymentHistoryLoading && <Text style={[styles.cardText, { color: palette.muted }]}>Loading payments…</Text>}
              {!paymentHistoryLoading && paymentHistoryDays.map((day: any) => (
                <Pressable key={day.dayKey} onPress={() => setSelectedPaymentDay(day.dayKey)} style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${pageAccent}40`, borderLeftColor: paymentMethodColor(selectedPaymentMethod || "", pageAccent), backgroundColor: `${paymentMethodColor(selectedPaymentMethod || "", pageAccent)}0D` }]}>
                  <View style={styles.bankRowCopy}>
                    <Text style={[styles.bankMethodPrimary, { color: paymentMethodColor(selectedPaymentMethod || "", pageAccent) }]}>{formatSessionDate(`${day.dayKey}T12:00:00`)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted }]}>{day.payments.length} payments</Text>
                  </View>
                  <View style={styles.bankActions}><Text style={[styles.bankAmount, { color: palette.text }]}>{formatCurrency(day.total)}</Text><Ionicons name="chevron-forward" size={20} color={pageAccent} /></View>
                </Pressable>
              ))}
              {!paymentHistoryLoading && !paymentHistoryDays.length && <Text style={[styles.cardText, { color: palette.muted }]}>No payments recorded in the last 7 days.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedPaymentDay}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedPaymentDay(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: pageAccent }]}> 
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                <Pressable onPress={() => setSelectedPaymentDay(null)} accessibilityLabel="Back to payment days" style={{ marginRight: 10, padding: 4 }}><Ionicons name="arrow-back" size={24} color={pageAccent} /></Pressable>
                <View><Text style={[styles.modalTitle, { color: palette.text }]}>{selectedPaymentMethod || "Payments"}</Text><Text style={[styles.modalMeta, { color: palette.muted }]}>{selectedPaymentDay ? formatSessionDate(`${selectedPaymentDay}T12:00:00`) : ""} · newest first</Text></View>
              </View>
              <Pressable onPress={() => setSelectedPaymentDay(null)} accessibilityLabel="Close payment details"><Ionicons name="close" size={25} color={palette.muted} /></Pressable>
            </View>
            <ScrollView style={styles.modalList} nestedScrollEnabled>
              {selectedPaymentDetailGroups.map((payment: any) => {
                const statuses = (payment.payments || [payment]).map((item: any) => String(item.bank_reconciliation_status || "pending").toLowerCase());
                const status = statuses.every((item: string) => item === "received") ? "received" : statuses.some((item: string) => item === "not_received") ? "not_received" : "pending";
                const received = status === "received";
                const notReceived = status === "not_received";
                const methodColor = paymentMethodColor(payment.method, pageAccent);
                const actionablePaymentIds = (payment.payments || [payment]).filter((item: any) => String(item.bank_reconciliation_status || "pending").toLowerCase() !== "received").map((item: any) => Number(item.id));
                return <View key={String(payment.payment_event_id)} style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${methodColor}40`, borderLeftColor: received ? "#2d9d72" : notReceived ? "#dd675d" : methodColor, backgroundColor: `${(received ? "#2d9d72" : notReceived ? "#dd675d" : methodColor)}0D` }]}> 
                  <View style={styles.bankRowCopy}>
                    <Text style={[styles.bankMethodPrimary, { color: received ? "#2d9d72" : notReceived ? "#dd675d" : methodColor }]}>{canonicalPaymentMethod(payment.method)}</Text>
                    <Text style={[styles.bankAmount, { color: palette.text, fontSize: 21, fontWeight: "900", marginTop: 2, marginLeft: 0, alignSelf: "flex-start" }]}>{formatCurrency(payment.receivedAmount)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted }]}>Payment received</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, fontSize: 15 }]}>{formatPaymentTime(payment.created_at)}</Text>
                  </View>
                  <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 2 }}>
                    <Text style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>Sale {formatCurrency(payment.amount)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>Tip {formatCurrency(payment.tipAmount)}</Text>
                    {(payment.payments || []).map((item: any) => <Text key={String(item.id)} style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>Order #{item.order_ticket || item.order_id} · {item.table_name || item.table_number || "Walk-in"}</Text>)}
                  </View>
                  <View style={styles.bankActions}>
                    {!received && !notReceived && <Pressable style={[styles.bankNotReceived, { borderColor: "#dd675d" }]} onPress={() => void reconcileBank(actionablePaymentIds, "not-received")} accessibilityLabel="Mark payment not received"><Ionicons name="close-circle-outline" size={20} color="#dd675d" /></Pressable>}
                    {!received && !notReceived && <Pressable accessibilityLabel="Mark payment received" style={[styles.bankCheckButton, { borderColor: pageAccent }]} onPress={() => void reconcileBank(actionablePaymentIds, "verify")}><Ionicons name="square-outline" size={24} color={pageAccent} /></Pressable>}
                  </View>
                </View>;
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedPosSession}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedPosSession(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: pageAccent }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: palette.text }]}>POS session details</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>
                  {selectedPosSession?.cashier_name || "POS session"} · {formatCurrency(selectedPosSessionReport?.summary?.revenue)}
                </Text>
              </View>
              <Pressable onPress={() => setSelectedPosSession(null)} accessibilityLabel="Close POS session details">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {(selectedPosSessionReport?.orders || []).map((order: any) => (
                <View key={String(order.id)} style={styles.modalOrder}>
                  <Text style={[styles.orderName, { color: palette.text }]}>#{order.id} · {order.table_name || order.table_number || "Walk-in"}</Text>
                  <Text style={[styles.orderMeta, { color: palette.muted }]}>
                    {order.status} · {order.waiter_name || "Unassigned"} · {formatCurrency(order.total)}
                  </Text>
                </View>
              ))}
              {!selectedPosSessionReport && <Text style={[styles.cardText, { color: palette.muted }]}>Loading session details…</Text>}
              {selectedPosSessionReport && !(selectedPosSessionReport.orders || []).length && <Text style={[styles.cardText, { color: palette.muted }]}>No orders recorded for this session.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedSalesDay}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedSalesDay(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: "#c99510" }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: palette.text }]}>Daily sales</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>
                  {selectedSalesDay ? formatSessionDate(`${selectedSalesDay}T12:00:00`) : ""} · {formatCurrency(selectedDailySalesOrders.reduce((total: number, order: any) => total + calculateMobileOrderTotal(order), 0))}
                </Text>
              </View>
              <Pressable onPress={() => setSelectedSalesDay(null)} accessibilityLabel="Close daily sales details">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {selectedDailySalesOrders.map((order: any) => (
                <View key={String(order.id)} style={styles.modalOrder}>
                  <Text style={[styles.orderName, { color: palette.text }]}>#{order.id} · {order.table_name || order.table_number || "Walk-in"}</Text>
                  <Text style={[styles.orderMeta, { color: palette.muted }]}>{order.status} · {order.waiter_name || "Unassigned"} · {formatCurrency(calculateMobileOrderTotal(order))}</Text>
                </View>
              ))}
              {!selectedDailySalesOrders.length && <Text style={[styles.cardText, { color: palette.muted }]}>No sales recorded for this date.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={cashPaymentsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCashPaymentsModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: pageAccent }]}> 
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                <Pressable onPress={() => setCashPaymentsModalVisible(false)} accessibilityLabel="Back to banks" style={{ marginRight: 10, padding: 4 }}>
                  <Ionicons name="arrow-back" size={24} color={pageAccent} />
                </Pressable>
                <View>
                  <Text style={[styles.modalTitle, { color: palette.text }]}>Cash payments</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>Last 7 days · POS sessions newest first</Text>
                </View>
              </View>
              <Pressable onPress={() => setCashPaymentsModalVisible(false)} accessibilityLabel="Close cash payments">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList} nestedScrollEnabled>
              {cashPaymentsLoading && <Text style={[styles.cardText, { color: palette.muted }]}>Loading cash payments…</Text>}
              {!cashPaymentsLoading && cashSessionRows.map((row: any) => (
                <Pressable key={row.sessionId} onPress={() => { setCashPaymentsModalVisible(false); setSelectedCashSession(row.sessionId); }} style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${pageAccent}40`, borderLeftColor: pageAccent, backgroundColor: `${pageAccent}0D` }]} accessibilityLabel={`Cash total for POS session ${row.sessionId}`}>
                  <View style={styles.bankRowCopy}>
                    <Text style={[styles.bankMethodPrimary, { color: pageAccent }]}>{row.displayName}</Text>
                    <View style={styles.bankRowTitle}>
                      <Text style={[styles.bankDetailText, { color: palette.muted }]}>{formatSessionDate(row.latestAt)}</Text>
                      <Text style={[styles.bankDetailText, { color: palette.muted }]}>{row.payments.length} payments</Text>
                    </View>
                  </View>
                  <View style={styles.bankActions}>
                    <Text style={[styles.bankAmount, { color: palette.text }]}>{formatCurrency(row.total)}</Text>
                    <Ionicons name="chevron-forward" size={20} color={pageAccent} />
                  </View>
                </Pressable>
              ))}
              {!cashPaymentsLoading && !cashSessionRows.length && <Text style={[styles.cardText, { color: palette.muted }]}>No cash payments recorded in the last 7 days.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedCashSession}
        transparent
        animationType="slide"
        onRequestClose={() => { setSelectedCashSession(null); setCashPaymentsModalVisible(true); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: pageAccent }]}> 
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                <Pressable onPress={() => { setSelectedCashSession(null); setCashPaymentsModalVisible(true); }} accessibilityLabel="Back to cash sessions" style={{ marginRight: 10, padding: 4 }}>
                  <Ionicons name="arrow-back" size={24} color={pageAccent} />
                </Pressable>
                <View>
                <Text style={[styles.modalTitle, { color: palette.text }]}>Cash payments</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>{selectedCashSession ? (cashSessionRows.find((row: any) => row.sessionId === selectedCashSession)?.displayName || selectedCashSession) : ""} · newest first</Text>
                </View>
              </View>
              <Pressable onPress={() => setSelectedCashSession(null)} accessibilityLabel="Close cash payments">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList} nestedScrollEnabled>
              {(cashPayments.filter((payment: any) => String(payment.session_id || "") === String(selectedCashSession || ""))).map((payment: any) => (
                <View key={String(payment.id)} style={[styles.bankRow, styles.bankRowSurface, { borderBottomColor: `${pageAccent}40`, borderLeftColor: pageAccent, backgroundColor: `${pageAccent}0D` }]}> 
                  <View style={styles.bankRowCopy}>
                    <Text style={[styles.bankMethodPrimary, { color: pageAccent }]}>Cash</Text>
                    <Text style={[styles.bankAmount, { color: palette.text, fontSize: 21, fontWeight: "900", marginTop: 2, marginLeft: 0, alignSelf: "flex-start" }]}>{formatCurrency(payment.received_amount ?? payment.amount)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted }]}>Payment received</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, fontSize: 15 }]}>{formatPaymentTime(payment.created_at)}</Text>
                  </View>
                  <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 2 }}>
                    <Text style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>Sale {formatCurrency(payment.amount)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>Tip {formatCurrency(payment.tip_amount || 0)}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>{payment.waiter_name || "Unassigned"}</Text>
                    <Text style={[styles.bankDetailText, { color: palette.muted, textAlign: "center" }]}>Order #{payment.order_ticket || payment.order_id} · {payment.table_name || payment.table_number || "Walk-in"}</Text>
                  </View>
                </View>
              ))}
              {selectedCashSession && !cashPayments.some((payment: any) => String(payment.session_id || "") === String(selectedCashSession)) && <Text style={[styles.cardText, { color: palette.muted }]}>No cash payments recorded for this session.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!selectedAttendanceStatus}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedAttendanceStatus(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.waiterModal, { backgroundColor: palette.surface, borderColor: selectedAttendanceStatus === "Present" ? "#18b981" : "#e05252" }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: palette.text }]}>{selectedAttendanceStatus} employees</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>{selectedAttendanceRecords.length} employees · {hrReport?.business_date || dateKey(hrDate)}</Text>
              </View>
              <Pressable onPress={() => setSelectedAttendanceStatus(null)} accessibilityLabel="Close attendance status details">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {selectedAttendanceRecords.map((employee: any) => (
                <View key={String(employee.employee_id)} style={[styles.modalOrder, { borderLeftWidth: 3, borderLeftColor: selectedAttendanceStatus === "Present" ? "#18b981" : "#e05252" }]}>
                  <View style={styles.employeeIdentity}>
                    {employee.employee_name === "Bereket Andarge" ? <Image source={require("./assets/bereket-andarge.png")} style={styles.employeePhoto} />
                      : employee.employee_name === "Mihret Jembere" ? <Image source={require("./assets/mihret-jembere.png")} style={styles.employeePhoto} />
                      : String(employee.employee_name || "").toLowerCase().startsWith("sara") ? <Image source={require("./assets/sara-waiter.png")} style={styles.employeePhoto} />
                      : String(employee.employee_name || "").toLowerCase().startsWith("danait") ? <Image source={require("./assets/danait-waiter.png")} style={styles.employeePhoto} />
                      : /tirhas|tirahs/.test(String(employee.employee_name || "").toLowerCase()) ? <Image source={require("./assets/tirhas-waiter.png")} style={styles.employeePhoto} />
                      : String(employee.employee_name || "").toLowerCase().startsWith("mulusaw") ? <Image source={require("./assets/mulusaw-employee.png")} style={styles.employeePhoto} />
                      : String(employee.employee_name || "").toLowerCase().startsWith("frehiwot") || String(employee.employee_name || "").toLowerCase().startsWith("frehiywot") ? <Image source={require("./assets/frehiwot-waiter.png")} style={styles.employeePhoto} />
                      : String(employee.employee_name || "").toLowerCase().startsWith("mahlet") ? <Image source={require("./assets/mahlet-waiter.png")} style={styles.employeePhoto} />
                      : /kidst|kidist/.test(String(employee.employee_name || "").toLowerCase()) && String(employee.employee_name || "").toLowerCase().includes("shiferaw") ? <Image source={require("./assets/kidst-employee.png")} style={styles.employeePhoto} />
                      : <View style={[styles.employeePhoto, styles.employeePlaceholder]}><Ionicons name="person-outline" size={25} color={palette.gold} /></View>}
                    <View style={styles.employeeDetails}>
                      <Text style={[styles.orderName, { color: palette.text }]}>{employee.employee_name || employee.employee_id}</Text>
                      <Text style={[styles.orderMeta, { color: palette.muted }]}>{employee.position || employee.department || "Employee"}{employee.clock_in_at ? ` · In ${employee.clock_in_at}` : ""}</Text>
                    </View>
                  </View>
                </View>
              ))}
              {!selectedAttendanceRecords.length && <Text style={[styles.cardText, { color: palette.muted }]}>No employees in this status.</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={appearanceOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAppearanceOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.appearanceModal, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: palette.text }]}>Appearance</Text>
                <Text style={[styles.modalMeta, { color: palette.muted }]}>Choose how MEEKAS looks on this device.</Text>
              </View>
              <Pressable onPress={() => setAppearanceOpen(false)} accessibilityLabel="Close appearance settings">
                <Ionicons name="close" size={25} color={palette.muted} />
              </Pressable>
            </View>
            {([
              ["light", "Light", "sunny-outline", "Keep the current day theme"],
              ["dark", "Dark", "moon-outline", "Use the MEEKAS dark palette"],
              ["system", "System", "phone-portrait-outline", "Follow this phone's setting"],
            ] as const).map(([value, label, icon, detail]) => {
              const selected = themePreference === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${label} appearance. ${detail}`}
                  onPress={() => chooseTheme(value)}
                  style={[styles.appearanceOption, { borderColor: selected ? palette.gold : palette.border, backgroundColor: selected ? `${palette.gold}16` : palette.bg }]}
                >
                  <View style={[styles.appearanceIcon, { backgroundColor: `${palette.gold}1F` }]}>
                    <Ionicons name={icon} size={20} color={palette.gold} />
                  </View>
                  <View style={styles.appearanceCopy}>
                    <Text style={[styles.appearanceOptionTitle, { color: palette.text }]}>{label}</Text>
                    <Text style={[styles.appearanceOptionDetail, { color: palette.muted }]}>{detail}</Text>
                  </View>
                  {selected && <Ionicons name="checkmark-circle" size={22} color={palette.gold} />}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Metric({
  size = "normal",
  icon,
  label,
  value,
  labelFontSize,
  pulse,
  palette,
  onPress,
  accent = palette.gold,
  tint = palette.surface,
  themeMode,
}: {
  size?: "wide" | "top" | "normal";
  icon: keyof typeof Ionicons.glyphMap;
  label?: string;
  value?: string;
  labelFontSize?: number;
  pulse: Animated.Value;
  onPress?: () => void;
  accent?: string;
  tint?: string;
  themeMode: "light" | "dark";
  palette: {
    gold: string;
    text: string;
    muted: string;
    surface: string;
    border: string;
  };
}) {
  const content = (
    <>
      <LinearGradient
        pointerEvents="none"
        colors={[`${accent}2e`, `${accent}00`]}
        style={styles.metricGlow}
      />
      <Animated.View
        style={[
          styles.metricIcon,
          size === "top" && styles.metricIconCompact,
          {
            backgroundColor: `${accent}18`,
            borderColor: `${accent}66`,
            transform: [
              {
                scale: pulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.96, 1.04],
                }),
              },
              { perspective: 500 },
              {
                rotateY: pulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: ["-2deg", "2deg"],
                }),
              },
            ],
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={size === "top" ? 27 : 32}
          color={accent}
        />
      </Animated.View>
      <View
        style={[styles.metricCopy, size === "top" && styles.metricCopyCompact]}
      >
        {label ? (
          <Text
            style={[
              styles.metricLabel,
              size === "top" && styles.metricLabelCompact,
              { color: palette.muted, fontSize: labelFontSize },
            ]}
          >
            {label}
          </Text>
        ) : null}
        {value ? (
          <Text
            style={[
              styles.metricValue,
              size === "top" && styles.metricValueCompact,
              { color: palette.text },
            ]}
          >
            {value}
          </Text>
        ) : null}
      </View>
    </>
  );
  return onPress ? (
    <Pressable
      style={[
        styles.metric,
        size === "wide" && styles.metricWide,
        size === "top" && styles.metricTop,
        {
          backgroundColor: themeMode === "light" ? tint : `${accent}18`,
          borderColor: accent,
          shadowColor: accent,
          shadowOpacity: themeMode === "light" ? 0.14 : 0.28,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 5 },
          elevation: 3,
        },
      ]}
      onPress={onPress}
    >
      {content}
    </Pressable>
  ) : (
    <View
      style={[
        styles.metric,
        size === "wide" && styles.metricWide,
        size === "top" && styles.metricTop,
        {
          backgroundColor: themeMode === "light" ? tint : `${accent}18`,
          borderColor: accent,
          shadowColor: accent,
          shadowOpacity: themeMode === "light" ? 0.14 : 0.28,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 5 },
          elevation: 3,
        },
      ]}
    >
      {content}
    </View>
  );
}

function BankCard({
  pulse,
  palette,
  themeMode,
  onPress,
}: {
  pulse: Animated.Value;
  palette: { text: string; surface: string; border: string };
  themeMode: "light" | "dark";
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.metric, styles.metricTop, styles.bankHomeCard, {
        backgroundColor: themeMode === "light" ? "#fff4e8" : "rgba(237,138,54,0.16)",
        borderColor: themeMode === "light" ? "#ed8a36" : "rgba(237,138,54,0.70)",
        shadowOpacity: themeMode === "light" ? 0.16 : 0.28,
      }]}
      onPress={onPress}
    >
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(237,138,54,0.24)", "rgba(237,138,54,0)"]}
        style={styles.metricGlow}
      />
      <Animated.View
        style={[
          styles.bankHomeIcons,
          {
            transform: [
              { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1.04] }) },
              { perspective: 500 },
              { rotateY: pulse.interpolate({ inputRange: [0, 1], outputRange: ["-2deg", "2deg"] }) },
            ],
          },
        ]}
      >
        {Object.entries(bankIconAssets).filter(([method]) => method !== "Yagout").map(([method, source]) => (
          <View key={method} style={styles.bankHomeIconFrame}>
            <Image source={source} style={styles.bankHomeIcon} resizeMode="contain" />
          </View>
        ))}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#17130b" },
  backgroundArt: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
  },
  artOrb: {
    position: "absolute",
    borderRadius: 999,
    opacity: 0.22,
  },
  artOrbGold: {
    width: 230,
    height: 230,
    top: -86,
    right: -80,
    backgroundColor: "#c28a5b",
  },
  artOrbPeach: {
    width: 190,
    height: 190,
    bottom: 120,
    left: -110,
    backgroundColor: "#d9b99a",
    opacity: 0.13,
  },
  artRingLarge: {
    position: "absolute",
    width: 310,
    height: 210,
    top: 132,
    right: -205,
    borderRadius: 180,
    borderWidth: 1,
    borderColor: "rgba(154,98,47,0.16)",
    transform: [{ rotate: "-18deg" }],
  },
  artRingSmall: {
    position: "absolute",
    width: 220,
    height: 150,
    bottom: 54,
    left: -152,
    borderRadius: 130,
    borderWidth: 1,
    borderColor: "rgba(126,87,57,0.13)",
    transform: [{ rotate: "24deg" }],
  },
  artGlyph: {
    position: "absolute",
    color: "rgba(154,98,47,0.14)",
    fontWeight: "900",
  },
  artGlyphTop: { top: 82, right: 40, fontSize: 22 },
  artGlyphBottom: { bottom: 96, right: 24, fontSize: 46 },
  artGlyphCoffee: { top: 236, left: 16, fontSize: 24, opacity: 0.7 },
  artGlyphPlate: { bottom: 270, right: 22, fontSize: 30, opacity: 0.55 },
  artGlyphLeaf: { top: 410, right: 12, fontSize: 38, opacity: 0.45 },
  bootLoader: { flex: 1 },
  splash: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    position: "relative",
  },
  splashFoodField: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  splashFoodMark: { position: "absolute", alignItems: "center", justifyContent: "center", borderWidth: 1 },
  splashLogo: { width: 218, height: 218 },
  container: { flex: 1, padding: 28, justifyContent: "center" },
  dashboardContainer: {
    justifyContent: "flex-start",
    paddingTop: 52,
    paddingBottom: 100,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  brandRow: { flexDirection: "row", alignItems: "center" },
  headerLogoFrame: {
    width: 48,
    height: 48,
    marginRight: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  headerLogoStroke: {
    position: "absolute",
    width: 52,
    height: 52,
    tintColor: "#090806",
    opacity: 0.92,
  },
  headerLogo: {
    width: 48,
    height: 48,
  },
  brandTitle: {
    color: "#fff8e6",
    fontSize: 27,
    fontWeight: "900",
    letterSpacing: 1,
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  appearanceButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 20,
  },
  eyebrow: {
    color: "#d8a928",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 3,
  },
  title: { color: "#fff8e6", fontSize: 36, fontWeight: "900", marginTop: 10 },
  subtitle: {
    color: "#c7bda7",
    fontSize: 16,
    lineHeight: 24,
    marginTop: 12,
    maxWidth: 420,
  },
  statusBanner: {
    borderWidth: 1,
    borderRadius: 22,
    padding: 13,
    marginTop: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  statusTitle: { fontSize: 15, fontWeight: "900" },
  statusMeta: { fontSize: 12, marginTop: 5 },
  statusDot: { width: 12, height: 12, borderRadius: 6 },
  card: {
    backgroundColor: "#211b10",
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 24,
    padding: 20,
    marginTop: 28,
  },
  recentCard: { padding: 16, marginTop: 18 },
  cardTitle: { color: "#fff8e6", fontSize: 18, fontWeight: "800" },
  cardText: { color: "#c7bda7", fontSize: 14, lineHeight: 21, marginTop: 8 },
  pin: {
    backgroundColor: "#211b10",
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 14,
    color: "#fff8e6",
    fontSize: 28,
    letterSpacing: 12,
    marginTop: 24,
    paddingHorizontal: 18,
    paddingVertical: 14,
    textAlign: "center",
  },
  button: {
    backgroundColor: "#7b4b2a",
    borderRadius: 22,
    marginTop: 14,
    paddingVertical: 15,
    alignItems: "center",
  },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: "#fffaf3", fontSize: 16, fontWeight: "900" },
  error: { color: "#fca5a5", fontSize: 13, fontWeight: "700", marginTop: 12 },
  iconButton: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  themeIcon: { fontSize: 27, fontWeight: "800" },
  signOutButton: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  signOutText: { fontSize: 13, fontWeight: "900" },
  appearanceModal: { width: "88%", maxWidth: 420, borderWidth: 1, borderRadius: 22, padding: 20 },
  appearanceOption: { minHeight: 70, borderWidth: 1, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 12, marginTop: 10 },
  appearanceIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  appearanceCopy: { flex: 1 },
  appearanceOptionTitle: { fontSize: 15, fontWeight: "900" },
  appearanceOptionDetail: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  backButton: { alignSelf: "flex-start", marginTop: 24, paddingVertical: 8 },
  backText: { color: "#d8a928", fontSize: 14, fontWeight: "900" },
  pageHeader: {
    marginTop: 5,
    marginBottom: 2,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  reportBack: { paddingVertical: 4, marginBottom: 2 },
  pageTitle: { fontSize: 25, fontWeight: "900", marginLeft: 8 },
  periodButtons: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 4,
    marginLeft: 8,
  },
  periodButton: {
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 7,
  },
  periodText: {
    color: "#c7bda7",
    fontSize: 10,
    fontWeight: "900",
    textTransform: "capitalize",
  },
  reportCard: { marginTop: 10 },
  ordersHeader: {
    marginTop: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  ordersHeaderTitle: { fontSize: 25, fontWeight: "900", marginLeft: 8 },
  ordersList: { maxHeight: 560 },
  bankList: { maxHeight: 560, marginTop: 14 },
  bankPageHeading: { flexDirection: "row", alignItems: "center", marginTop: 8, marginBottom: 8, paddingHorizontal: 2 },
  bankCashSection: { marginTop: 8, padding: 16, borderRadius: 24, shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  bankTransfersSection: { marginTop: 10, padding: 16, borderRadius: 24, overflow: "hidden", shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  bankTransferTotalsViewport: { marginTop: 12, marginBottom: 10, overflow: "hidden" },
  bankTransferTotalsTrack: { flexDirection: "row", alignItems: "center" },
  bankTransferTotalsTextRow: { flexDirection: "row", gap: 18, paddingHorizontal: 2, paddingVertical: 2, alignItems: "center" },
  bankTransferTotalText: { fontSize: 13, fontWeight: "900" },
  bankTransferMarqueeSeparator: { marginHorizontal: 8 },
  bankCashSummary: {
    marginTop: 0,
    borderWidth: 0,
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  bankCashLabel: { fontSize: 16, fontWeight: "900" },
  bankCashValue: { fontSize: 19, fontWeight: "900" },
  bankTransfersHeader: { flexDirection: "row", alignItems: "center", marginTop: 18, marginBottom: 2, gap: 8, overflow: "visible" },
  bankTransfersTitle: { fontSize: 18, fontWeight: "900", letterSpacing: 0.2 },
  bankMethodFilterRail: { flex: 1, minWidth: 0, overflow: "visible" },
  bankMethodFilters: { gap: 6, paddingLeft: 4, paddingRight: 2 },
  bankMethodFloat: { overflow: "visible", zIndex: 1, marginHorizontal: 4 },
  bankMethodFloatActive: {
    zIndex: 20,
    marginHorizontal: 8,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 7 },
    elevation: 8,
  },
  bankMethodFilter: { width: 30, height: 30, borderRadius: 9, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(118,107,89,0.28)", backgroundColor: "rgba(255,255,255,0.48)" },
  bankMethodFilterImage: { width: 22, height: 22 },
  bankRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderBottomWidth: 1,
    paddingVertical: 15,
  },
  bankRowSurface: { borderLeftWidth: 3, borderRadius: 17, paddingHorizontal: 12, marginBottom: 9, borderBottomWidth: 1 },
  bankPaymentGroup: { marginBottom: 10 },
  bankGroupTitle: { fontSize: 14, fontWeight: "900", letterSpacing: 0.3, paddingVertical: 7, paddingHorizontal: 4 },
  bankRowCopy: { flex: 1, minWidth: 0 },
  bankMethodPrimary: { fontSize: 17, lineHeight: 20, fontWeight: "900", letterSpacing: 0.2, marginBottom: 4 },
  bankRowTitle: { flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" },
  bankRowDetails: { flexDirection: "row", alignItems: "center", gap: 9, marginTop: 5, flexWrap: "wrap" },
  bankDetailText: { fontSize: 10, lineHeight: 14, fontWeight: "700" },
  bankAmount: { fontSize: 14, fontWeight: "900", marginLeft: "auto" },
  bankStatus: { fontSize: 11, fontWeight: "800", marginTop: 4 },
  bankActions: { flexDirection: "row", alignItems: "center", gap: 12, marginLeft: 8 },
  bankNotReceived: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderWidth: 1, borderRadius: 9 },
  bankNotReceivedText: { color: "#dd675d", fontSize: 9, fontWeight: "900" },
  bankCheckButton: { width: 32, height: 32, alignItems: "center", justifyContent: "center", borderWidth: 1, borderRadius: 9 },
  displayScreen: { flex: 1, minHeight: 420 },
  displayContainer: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, flexGrow: 1 },
  displayTopBar: { height: "10%", minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "rgba(216,169,40,0.32)", paddingHorizontal: 8 },
  displayBody: { flex: 1, flexDirection: "row", minHeight: 360, paddingTop: 8 },
  displayStations: { width: "20%", paddingVertical: 8, paddingHorizontal: 6, borderRightWidth: 1, borderRightColor: "rgba(216,169,40,0.24)", gap: 8 },
  displayStation: { minHeight: 60, borderRadius: 18, paddingHorizontal: 8, paddingVertical: 9, alignItems: "center", justifyContent: "center", gap: 5 },
  displayStationActive: { backgroundColor: "rgba(216,169,40,0.16)", borderWidth: 1, borderColor: "rgba(216,169,40,0.7)", shadowColor: "#d8a928", shadowOpacity: 0.2, shadowRadius: 8, elevation: 2 },
  displayStationText: { fontSize: 10, fontWeight: "900", textAlign: "center" },
  displayContent: { flex: 1, minWidth: 0, paddingLeft: 10 },
  displayComingSoon: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, borderRadius: 16, backgroundColor: "rgba(24,28,26,0.55)" },
  displayComingSoonText: { fontSize: 18, fontWeight: "900", letterSpacing: 0.5 },
  displayStatusRail: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 10 },
  displayStatusLabel: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 3 },
  displayStatusActive: { backgroundColor: "rgba(216,169,40,0.14)", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 4 },
  displayStatusDot: { width: 8, height: 8, borderRadius: 4 },
  displayStatusText: { fontSize: 10, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.4 },
  displayStatusCount: { fontSize: 10, fontWeight: "900" },
  displayLiveDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#18b981", marginRight: 8 },
  displayOrders: { paddingVertical: 12, paddingHorizontal: 4, width: "100%", flexGrow: 1 },
  displayGrid: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", rowGap: 10 },
  displayTicket: { width: "19%", borderWidth: 1, borderLeftWidth: 4, borderRadius: 18, padding: 12, backgroundColor: "rgba(35,25,20,0.96)", shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 8, elevation: 2 },
  displayTicketTitle: { fontSize: 15, fontWeight: "900", letterSpacing: 0.4 },
  displayTicketStatus: { fontSize: 9, fontWeight: "900", textTransform: "uppercase", marginTop: 4, marginBottom: 10, letterSpacing: 0.5 },
  displayTicketTiming: { fontSize: 9, fontWeight: "800", marginTop: -5, marginBottom: 9, letterSpacing: 0.2 },
  displayItem: { fontSize: 11, fontWeight: "800", marginBottom: 5, lineHeight: 15 },
  fixedRefresh: {
    position: "absolute",
    left: 28,
    right: 28,
    bottom: 18,
    zIndex: 10,
  },
  sortButtons: { flexDirection: "row", gap: 8, marginTop: 16 },
  sortButton: {
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  sortButtonActive: { backgroundColor: "#965c36" },
  sortText: { color: "#c7bda7", fontSize: 12, fontWeight: "800" },
  sortTextActive: { color: "#17130b" },
  openLink: {
    color: "#d8a928",
    fontSize: 13,
    fontWeight: "900",
    marginTop: 16,
  },
  loader: { marginTop: 22 },
  tabs: { width: "100%", height: 50, marginTop: 20, flexDirection: "row", gap: 8 },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.58)",
    borderColor: "rgba(154,98,47,0.28)",
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 4,
    paddingVertical: 8,
    shadowColor: "#8d5b3c",
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  tabActive: { backgroundColor: "#7c4328", borderColor: "#965c36", shadowOpacity: 0.22, elevation: 4 },
  foodBeveragesTab: { flex: 1.1, paddingHorizontal: 4 },
  inventoryTab: { flex: 1.15 },
  tabText: {
    color: "#c7bda7",
    fontSize: 13,
    fontWeight: "900",
    letterSpacing: 0.2,
    textTransform: "capitalize",
  },
  tabTextActive: { color: "#fff8f0" },
  foodBeveragesTabText: { fontSize: 10 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 24 },
  quickGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18 },
  hrHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  hrCard: { minHeight: 560 },
  hrAttendanceCard: { minHeight: 680, paddingBottom: 28, marginBottom: 16 },
  hrAttendanceList: { flex: 1, minHeight: 280, marginTop: 8 },
  employeeIdentity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  hrEmployeeRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  employeeDetails: { flex: 1, minWidth: 0 },
  employeeStatus: { fontSize: 12, fontWeight: "900", marginTop: 5 },
  attendanceDot: { width: 16, height: 16, borderRadius: 8, marginLeft: 6 },
  employeePhoto: { width: 72, height: 72, borderRadius: 10 },
  employeePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(216,169,40,0.14)",
    borderWidth: 1,
    borderColor: "rgba(216,169,40,0.42)",
    zIndex: 1,
  },
  hrToolbar: {
    position: "absolute",
    top: 4,
    right: 12,
    left: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    zIndex: 5,
  },
  hrPeriodButtons: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: 5,
    marginLeft: 4,
  },
  hrRefreshButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(216,169,40,0.5)",
  },
  quickCard: {
    backgroundColor: "#211b10",
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 22,
    overflow: "visible",
    padding: 14,
    width: "47%",
    minHeight: 88,
    flexDirection: "row",
    alignItems: "center",
  },
  quickCardWide: { width: "63%" },
  quickCardCompact: { width: "31%", paddingHorizontal: 9 },
  quickCardCancellation: { width: "53%" },
  quickCardFinance: { width: "41%" },
  quickCardGlow: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 42,
    borderRadius: 16,
    zIndex: 0,
  },
  quickIcon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    borderWidth: 1,
    borderColor: "rgba(201,149,16,0.32)",
    shadowColor: "#c99510",
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
    zIndex: 1,
  },
  quickCopy: {
    flex: 1,
    minWidth: 0,
    marginLeft: 10,
    zIndex: 1,
  },
  quickLabel: {
    color: "#fff8e6",
    fontSize: 15,
    lineHeight: 18,
    fontWeight: "900",
    textShadowColor: "rgba(255,255,255,0.42)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 1,
  },
  quickLabelLarge: { fontSize: 18, lineHeight: 21 },
  quickHint: {
    color: "#b8aa90",
    fontSize: 11,
    lineHeight: 14,
    marginTop: 4,
    textShadowColor: "rgba(0,0,0,0.12)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 1,
  },
  quickArrow: {
    color: "#d8a928",
    fontSize: 22,
    fontWeight: "800",
    position: "absolute",
    right: 14,
    bottom: 10,
    zIndex: 1,
  },
  operationsHero: {
    minHeight: 176,
    marginTop: 18,
    marginBottom: 24,
    borderWidth: 1,
    borderRadius: 22,
    overflow: "hidden",
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  messagePanel: {
    minHeight: 142,
    marginTop: 18,
    marginBottom: 24,
    borderWidth: 1,
    borderRadius: 22,
    padding: 12,
    flexDirection: "row",
    gap: 14,
    overflow: "hidden",
  },
  messageDock: {
    minHeight: 142,
    marginTop: 18,
    marginBottom: 24,
    width: "100%",
    justifyContent: "center",
    alignItems: "flex-start",
  },
  messageIdentity: {
    width: "25%",
    minWidth: 72,
    alignItems: "center",
    justifyContent: "center",
  },
  messageIconStage: {
    width: 78,
    height: 78,
    borderRadius: 25,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowOpacity: 0.22,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
    transform: [{ translateY: -20 }],
  },
  messageIconBackplate: {
    position: "absolute",
    width: 58,
    height: 58,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.26)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.5)",
    transform: [{ rotate: "-8deg" }],
  },
  messageIconBadge: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 25,
    height: 25,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.72)",
  },
  messageList: { flex: 1, minWidth: 0 },
  messageListHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 2 },
  messageListTitle: { fontSize: 15, fontWeight: "900" },
  messageListCount: { fontSize: 13, fontWeight: "900" },
  messageRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, paddingVertical: 7, gap: 8 },
  messageStatusDot: { width: 8, height: 8, borderRadius: 4 },
  messageCopy: { flex: 1, minWidth: 0 },
  messageTitle: { fontSize: 12, fontWeight: "900" },
  messagePreview: { fontSize: 11, marginTop: 3 },
  messageEmpty: { fontSize: 12, marginTop: 20, textAlign: "center" },
  messageDetailsList: { maxHeight: 620, marginTop: 10 },
  messageDetailCard: { borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 12 },
  messageDetailHeader: { flexDirection: "row", alignItems: "center", gap: 9 },
  messageBody: { fontSize: 14, lineHeight: 21, marginTop: 14 },
  messageAttachments: { marginTop: 14, gap: 7 },
  messageAttachment: { flexDirection: "row", alignItems: "center", gap: 7, borderWidth: 1, borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7 },
  heroGradient: {
    flex: 1,
    minHeight: 176,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  heroGlow: {
    position: "absolute",
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: "rgba(216,169,40,0.10)",
  },
  heroFlowLine: {
    position: "absolute",
    left: "38%",
    right: "8%",
    top: 89,
    height: 2,
    backgroundColor: "rgba(216,169,40,0.38)",
    transform: [{ rotate: "-8deg" }],
  },
  heroBrandPanel: {
    position: "absolute",
    left: 20,
    top: 22,
    width: 128,
    alignItems: "center",
  },
  heroBrandShadow: {
    position: "absolute",
    top: 12,
    width: 112,
    height: 104,
    borderRadius: 22,
    backgroundColor: "rgba(0,0,0,0.36)",
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 8, height: 12 },
    elevation: 12,
  },
  heroBrandCard: {
    width: 112,
    height: 104,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11,22,21,0.78)",
    borderColor: "rgba(228,188,72,0.82)",
    borderWidth: 1.5,
    shadowColor: "#e1b23a",
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  heroBrandLabel: {
    marginTop: 9,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 2.2,
  },
  heroNode: {
    position: "absolute",
    width: 40,
    height: 40,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11,22,21,0.72)",
    borderColor: "rgba(216,169,40,0.48)",
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  heroNodeOne: { top: 29, right: 74 },
  heroNodeTwo: { top: 78, right: 27 },
  heroNodeThree: { bottom: 48, right: 70 },
  heroNodeFour: { bottom: 30, right: 21 },
  heroStageShadow: {
    position: "absolute",
    width: 164,
    height: 74,
    borderRadius: 22,
    backgroundColor: "rgba(0,0,0,0.42)",
    shadowColor: "#000",
    shadowOpacity: 0.5,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 14 },
    elevation: 14,
  },
  heroStage: {
    width: 152,
    height: 124,
    alignItems: "center",
    justifyContent: "flex-start",
    shadowColor: "#e1b23a",
    shadowOpacity: 0.32,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  heroStageTop: {
    width: 142,
    height: 104,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10,20,19,0.68)",
    borderColor: "rgba(228,188,72,0.8)",
    borderWidth: 1.5,
    shadowColor: "#e1b23a",
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  heroStageEdge: {
    width: 126,
    height: 18,
    marginTop: -7,
    borderRadius: 8,
    backgroundColor: "rgba(174,125,20,0.72)",
    borderColor: "rgba(250,216,119,0.5)",
    borderWidth: 1,
  },
  heroLogo: { width: 92, height: 92 },
  heroTrace: {
    position: "absolute",
    height: 1,
    width: 145,
    backgroundColor: "#d8a928",
    opacity: 0.22,
  },
  heroTraceOne: { top: 62, left: 12, transform: [{ rotate: "18deg" }] },
  heroTraceTwo: { bottom: 70, right: 12, transform: [{ rotate: "-18deg" }] },
  heroIcon: { position: "absolute", fontSize: 24, opacity: 0.8 },
  heroIconWrap: {
    position: "absolute",
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "rgba(216,169,40,0.35)",
    backgroundColor: "rgba(10,20,19,0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
  heroIconOne: { top: 28, left: 34 },
  heroIconTwo: { top: 44, right: 42 },
  heroIconThree: { bottom: 54, left: 58 },
  heroIconFour: { bottom: 34, right: 42 },
  heroIconFive: { top: 92, left: 18 },
  heroFooter: { position: "absolute", left: 18, bottom: 15 },
  heroTitle: { fontSize: 16, fontWeight: "900" },
  heroHint: { fontSize: 11, marginTop: 3 },
  metric: {
    backgroundColor: "#211b10",
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 22,
    overflow: "visible",
    padding: 14,
    width: "47%",
    minHeight: 92,
    flexDirection: "row",
    alignItems: "center",
  },
  metricWide: { width: "63%" },
  metricTop: {
    width: "31%",
    paddingHorizontal: 10,
    flexDirection: "column",
    justifyContent: "center",
    alignItems: "center",
    gap: 2,
  },
  bankHomeCard: {
    backgroundColor: "#fff4e8",
    borderColor: "#ed8a36",
    shadowColor: "#ed8a36",
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 3,
  },
  bankHomeIcons: {
    width: "100%",
    flex: 1,
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    zIndex: 1,
  },
  bankHomeIconFrame: {
    width: 30,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  bankHomeIcon: { width: 32, height: 32 },
  bankHomeLabel: { fontSize: 14, fontWeight: "900", marginTop: 3, zIndex: 1, letterSpacing: 0.4 },
  // The home cards deliberately use one surface. Keeping this transparent
  // removes the former inset band behind each card's content.
  metricGlow: {
    display: "none",
  },
  metricIcon: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(201,149,16,0.32)",
    shadowColor: "#c99510",
    shadowOpacity: 0.24,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
    zIndex: 1,
  },
  metricIconCompact: { width: 42, height: 42 },
  metricCopy: { flex: 1, marginLeft: 10, minWidth: 0, zIndex: 1 },
  metricCopyCompact: {
    marginLeft: 0,
    width: "100%",
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 4,
    transform: [{ translateY: -3 }],
  },
  metricLabel: {
    color: "#a99c82",
    fontSize: 17,
    fontWeight: "800",
    textShadowColor: "rgba(255,255,255,0.3)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 1,
  },
  metricValue: {
    color: "#fff8e6",
    fontSize: 23,
    fontWeight: "900",
    marginTop: 5,
    textShadowColor: "rgba(255,255,255,0.48)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 1,
  },
  metricLabelCompact: { fontSize: 10, textAlign: "center" },
  metricValueCompact: { fontSize: 15, marginTop: 0, textAlign: "center" },
  orderRow: {
    borderTopColor: "#3b2e15",
    borderTopWidth: 1,
    paddingVertical: 12,
  },
  orderName: { color: "#fff8e6", fontSize: 14, fontWeight: "800" },
  orderMeta: {
    color: "#b8aa90",
    fontSize: 12,
    marginTop: 4,
    textTransform: "capitalize",
  },
  requestHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  requestReason: {
    color: "#d8a928",
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 20,
    marginTop: 8,
  },
  detailText: { color: "#d8a928", fontSize: 12, lineHeight: 19, marginTop: 8 },
  selectedRow: {
    backgroundColor: "#3a2b0d",
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  rankRow: {
    flexDirection: "row",
    alignItems: "center",
    borderTopColor: "#3b2e15",
    borderTopWidth: 1,
    paddingVertical: 13,
    gap: 10,
  },
  rankNumber: { width: 28, fontSize: 14, fontWeight: "900" },
  rankCopy: { flex: 1, minWidth: 0 },
  lowerRanksCard: { paddingBottom: 14 },
  rankedList: { maxHeight: 310 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.62)",
    justifyContent: "center",
    padding: 20,
  },
  waiterModal: {
    maxHeight: "82%",
    borderWidth: 1,
    borderRadius: 22,
    padding: 20,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  modalTitle: { fontSize: 24, fontWeight: "900" },
  modalMeta: { fontSize: 12, marginTop: 5 },
  modalList: { maxHeight: 520 },
  modalOrder: {
    borderTopColor: "#3b2e15",
    borderTopWidth: 1,
    paddingVertical: 13,
  },
  modalItem: { fontSize: 12, marginTop: 5 },
  financeGrid: { flexDirection: "row", gap: 10, marginTop: 16 },
  financePageCard: { borderRadius: 20, padding: 16, shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  financeLayout: { flexDirection: "row", gap: 10, marginTop: 16 },
  financeSalesWide: {
    flex: 2,
    backgroundColor: "#2b2110",
    borderRadius: 16,
    padding: 18,
    justifyContent: "center",
    minHeight: 155,
  },
  financeStack: { flex: 1, gap: 10 },
  financeTile: {
    flex: 1,
    backgroundColor: "#2b2110",
    borderRadius: 16,
    padding: 15,
  },
  financeLabel: { color: "#c7bda7", fontSize: 13, fontWeight: "900", letterSpacing: 0.2 },
  financeValue: {
    color: "#fff8e6",
    fontSize: 22,
    fontWeight: "900",
    marginTop: 5,
  },
  financeMethodRow: { borderBottomWidth: 1, paddingVertical: 12, paddingHorizontal: 8, borderRadius: 10, marginTop: 4 },
  sessionReportRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderLeftWidth: 3, borderRadius: 12, paddingVertical: 15, paddingHorizontal: 10, marginTop: 8 },
  sessionReportCopy: { flex: 1, minWidth: 0 },
  sessionReportDate: { fontSize: 11, fontWeight: "800", marginHorizontal: 12 },
  dailySalesRows: { marginTop: 10 },
  salesDatePickerRow: { minHeight: 72, flexDirection: "row", alignItems: "center", borderRadius: 22, borderWidth: 1, borderColor: "rgba(150,92,54,0.35)", backgroundColor: "#f7eee5", paddingHorizontal: 16, marginTop: 12, marginBottom: 12 },
  salesDatePickerCopy: { flex: 1, marginLeft: 9 },
  salesDatePickerLabel: { fontSize: 11, fontWeight: "800" },
  salesDatePickerValue: { fontSize: 13, fontWeight: "900", marginTop: 2 },
  salesPickDatesButton: { width: "22%", minHeight: 42, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  salesPickDatesText: { color: "#17130b", fontSize: 14, fontWeight: "900", textAlign: "center", letterSpacing: 0.5 },
  salesDetailsRowsContainer: { backgroundColor: "transparent", borderColor: "transparent", borderWidth: 0, shadowOpacity: 0, shadowRadius: 0, elevation: 0, padding: 0 },
  sessionRowsContainer: { backgroundColor: "transparent", borderColor: "transparent", borderWidth: 0, shadowOpacity: 0, shadowRadius: 0, elevation: 0, padding: 0 },
  sectionLabel: {
    color: "#d8a928",
    fontSize: 13,
    fontWeight: "900",
    marginTop: 22,
    marginBottom: 2,
  },
  dateFields: { flexDirection: "row", gap: 10, marginTop: 16 },
  dateField: {
    flex: 1,
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  dateLabel: { color: "#c7bda7", fontSize: 11, fontWeight: "800" },
  dateValue: {
    color: "#fff8e6",
    fontSize: 15,
    fontWeight: "900",
    marginTop: 5,
  },
});
