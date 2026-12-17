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
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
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
} from "./src/api";

const API_BASE = (
  process.env.EXPO_PUBLIC_API_BASE || "http://77.216.217.129"
).replace(/\/$/, "");
const TENANT_ID = process.env.EXPO_PUBLIC_TENANT_ID || "tenant_001";
const splashIcons = [
  { symbol: "☕", left: "10%", top: "19%" },
  { symbol: "🍽", left: "78%", top: "24%" },
  { symbol: "🥐", left: "13%", top: "67%" },
  { symbol: "🍹", left: "77%", top: "70%" },
  { symbol: "☕", left: "46%", top: "10%" },
  { symbol: "✦", left: "88%", top: "47%" },
  { symbol: "✧", left: "7%", top: "46%" },
];

export default function App() {
  const [pin, setPin] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<any>(null);
  const [waiterReport, setWaiterReport] = useState<any>(null);
  const [session, setSession] = useState<any>(null);
  const [sessionReport, setSessionReport] = useState<any>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [cancellations, setCancellations] = useState<any[]>([]);
  const [loadingReport, setLoadingReport] = useState(false);
  const [booting, setBooting] = useState(true);
  const [screen, setScreen] = useState<
    | "home"
    | "orders"
    | "reports"
    | "waiters"
    | "sessions"
    | "hr"
    | "cancellations"
    | "finances"
    | "salesDetails"
    | "display"
  >("home");
  const [kitchenOrders, setKitchenOrders] = useState<any[]>([]);
  const [displayCategory, setDisplayCategory] = useState<"kitchen" | "juice" | "cake" | "barista" | "coffee">("kitchen");
  const [displayStatus, setDisplayStatus] = useState<"all" | "queued" | "preparing" | "ready" | "completed">("all");
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [selectedWaiter, setSelectedWaiter] = useState<any>(null);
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
  const bootPulse = useRef(new Animated.Value(0)).current;
  // Day theme is the default for new installs; users can still switch themes
  // and their explicit preference remains persisted.
  const [themeMode, setThemeMode] = useState<"dark" | "light">("light");
  const palette =
    themeMode === "dark"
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
          bg: "#fff8f2",
          surface: "#fffdf9",
          border: "#ead9c8",
          text: "#241b16",
          muted: "#796a62",
          gold: "#e58a2b",
        };
  const themedCard = {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    shadowColor: themeMode === "light" ? "#b86b32" : "#000000",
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
  const visibleKitchenOrders = displayStatus === "all"
    ? kitchenOrders
    : kitchenOrders.filter((order: any) => String(order.status || "queued").toLowerCase() === displayStatus);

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
        await SecureStore.setItemAsync(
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
        await SecureStore.deleteItemAsync("meekas-admin-access-token");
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

  useEffect(() => {
    void loadDashboard();
  }, [token]);
  useEffect(() => {
    if (!token || screen !== "orders") return;
    const timer = setInterval(() => {
      void loadDashboard();
    }, 10000);
    return () => clearInterval(timer);
  }, [token, screen]);

  useEffect(() => {
    if (screen !== "display") {
      void ScreenOrientation.unlockAsync();
      return;
    }
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    void loadKitchenDisplay();
    const timer = setInterval(() => void loadKitchenDisplay(), 5000);
    return () => clearInterval(timer);
  }, [screen, token]);

  useEffect(() => {
    const minimumSplash = new Promise<void>((resolve) =>
      setTimeout(resolve, 5000),
    );
    void Promise.all([
      SecureStore.getItemAsync("meekas-admin-access-token"),
      SecureStore.getItemAsync("meekas-admin-theme"),
      minimumSplash,
    ])
      .then(([savedToken, savedTheme]) => {
        if (savedToken) setToken(savedToken);
        if (savedTheme === "light" || savedTheme === "dark")
          setThemeMode(savedTheme);
      })
      .finally(() => setBooting(false));
  }, []);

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
      outputRange: [0.96, 1.04],
    });
    const logoOpacity = bootPulse.interpolate({
      inputRange: [0, 1],
      outputRange: [0.78, 1],
    });
    const iconScale = bootPulse.interpolate({
      inputRange: [0, 0.72, 1],
      outputRange: [0.7, 0.92, 1.65],
    });
    return (
      <SafeAreaView
        style={[styles.safe, styles.splash, { backgroundColor: palette.bg }]}
      >
        <View
          style={[
            styles.splashTrace,
            styles.traceTop,
            { backgroundColor: palette.gold },
          ]}
        />
        <View
          style={[
            styles.splashTrace,
            styles.traceBottom,
            { backgroundColor: palette.gold },
          ]}
        />
        {splashIcons.map((item, index) => (
          <Animated.Text
            key={`${item.symbol}-${index}`}
            style={[
              styles.splashIcon,
              {
                left: item.left,
                top: item.top,
                color: palette.gold,
                opacity: bootPulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.24, 0.72],
                }),
                transform: [{ scale: iconScale }],
              },
            ]}
          >
            {item.symbol}
          </Animated.Text>
        ))}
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
        <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
        <View style={styles.container}>
          <Text style={[styles.eyebrow, { color: palette.gold }]}>
            MEEKA'S ERP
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
      <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
      <ScrollView
        contentContainerStyle={[
          styles.container,
          styles.dashboardContainer,
          screen === "display" && styles.displayContainer,
        ]}
      >
        {screen !== "display" && <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            <Image
              source={require("./assets/icon-main.png")}
              style={styles.headerLogo}
              resizeMode="contain"
            />
            <Text style={[styles.brandTitle, { color: palette.text }]}>
              MEEKA'S ERP
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              style={styles.iconButton}
              accessibilityLabel="Change theme"
              onPress={() => {
                const next = themeMode === "dark" ? "light" : "dark";
                setThemeMode(next);
                void SecureStore.setItemAsync("meekas-admin-theme", next);
              }}
            >
              <Text style={[styles.themeIcon, { color: palette.gold }]}>
                {themeMode === "dark" ? "☼" : "☾"}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.signOutButton, { borderColor: palette.border }]}
              accessibilityLabel="Sign out"
              onPress={() => {
                void SecureStore.deleteItemAsync("meekas-admin-access-token");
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
          screen !== "finances" &&
          screen !== "salesDetails" &&
          screen !== "hr" &&
          screen !== "display" && (
            <View
              style={[
                styles.statusBanner,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  ...themedDepth,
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
        {loadingReport && (
          <ActivityIndicator color={palette.gold} style={styles.loader} />
        )}
        {!!error && <Text style={styles.error}>{error}</Text>}
        {screen !== "orders" &&
          screen !== "reports" &&
          screen !== "waiters" &&
          screen !== "finances" &&
          screen !== "salesDetails" &&
          screen !== "hr" &&
          screen !== "display" && (
            <View style={styles.tabs}>
              {(["home", "orders", "waiters", "sessions"] as const).map(
                (item) => (
                  <Pressable
                    key={item}
                    style={[styles.tab, screen === item && styles.tabActive]}
                    onPress={() => setScreen(item)}
                  >
                    <Text
                      style={[
                        styles.tabText,
                        screen === item && styles.tabTextActive,
                      ]}
                    >
                      {item}
                    </Text>
                  </Pressable>
                ),
              )}
            </View>
          )}
        {screen === "reports" && (
          <View style={styles.pageHeader}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={palette.gold} />
            </Pressable>
            <Text style={[styles.pageTitle, { color: palette.text }]}>
              Performances
            </Text>
          </View>
        )}
        {screen === "waiters" && (
          <View style={styles.pageHeader}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={palette.gold} />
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
                    waiterPeriod === period && styles.sortButtonActive,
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
        {screen === "orders" && (
          <View
            style={[
              styles.ordersHeader,
              {
                backgroundColor: themeMode === "dark" ? "#3a2b0d" : "#fff0df",
                borderColor: palette.gold,
              },
            ]}
          >
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={palette.gold} />
            </Pressable>
            <Text style={[styles.ordersHeaderTitle, { color: palette.text }]}>
              Live orders
            </Text>
          </View>
        )}
        {screen === "display" && (
          <View style={styles.displayScreen}>
            <View style={styles.displayTopBar}>
              <Pressable
                style={styles.reportBack}
                accessibilityLabel="Back home"
                onPress={() => setScreen("home")}
              >
                <Ionicons name="arrow-back" size={23} color={palette.gold} />
              </Pressable>
              <View style={styles.displayLiveDot} />
            </View>
            <View style={styles.displayBody}>
              <View style={styles.displayStations}>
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
              <View style={styles.displayContent}>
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
                      {visibleKitchenOrders.map((order: any) => (
                        <View key={String(order.id)} style={[styles.displayTicket, { backgroundColor: themeMode === "light" ? "#fffdf8" : "rgba(24,28,26,0.94)", borderColor: palette.border, borderLeftColor: String(order.status || "queued").toLowerCase() === "ready" ? "#18b981" : String(order.status || "queued").toLowerCase() === "preparing" ? palette.gold : String(order.status || "queued").toLowerCase() === "completed" ? "#64748b" : "#f59e0b" }]}>
                          <Text style={[styles.displayTicketTitle, { color: palette.text }]}>{order.table_name || order.table_number || "Walk-in"}</Text>
                          <Text style={[styles.displayTicketStatus, { color: palette.gold }]}>{String(order.status || "queued").toLowerCase() === "queued" ? "New" : order.status || "Preparing"}</Text>
                          {(order.items || []).map((item: any, index: number) => <Text key={`${order.id}-${index}`} style={[styles.displayItem, { color: palette.text }]}>{item.qty}× {item.name}</Text>)}
                        </View>
                      ))}
                    </View>
                  </ScrollView>
                )}
              </View>
            </View>
          </View>
        )}
        {screen === "finances" && (
          <View style={styles.pageHeader}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={palette.gold} />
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
                    financePeriod === period && styles.sortButtonActive,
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
          <View style={styles.pageHeader}>
            <Pressable
              style={styles.reportBack}
              accessibilityLabel="Back home"
              onPress={() => setScreen("home")}
            >
              <Ionicons name="arrow-back" size={23} color={palette.gold} />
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
              icon="cash-outline"
              label="POS sales"
              value={`${Number(liveSummary.revenue || 0).toFixed(2)} Br`}
              pulse={bootPulse}
              palette={palette}
            />
            <Metric
              size="top"
              icon="receipt-outline"
              label="Tickets"
              value={String(liveSummary.total_tickets || 0)}
              pulse={bootPulse}
              palette={palette}
            />
            <Metric
              icon="lock-open-outline"
              label="Display"
              value="KDS"
              pulse={bootPulse}
              palette={palette}
              onPress={() => setScreen("display")}
            />
            <Pressable
              style={[
                styles.metric,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                },
              ]}
              onPress={() => setScreen("salesDetails")}
            >
              <View style={styles.metricIcon}>
                <Ionicons
                  name="calendar-outline"
                  size={32}
                  color={palette.gold}
                />
              </View>
              <View style={styles.metricCopy}>
                <Text style={[styles.metricLabel, { color: palette.muted }]}>
                  Sales details
                </Text>
                <Text style={[styles.metricValue, { color: palette.text }]}>
                  By date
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
                },
                {
                  label: "HR",
                  icon: "people-outline",
                  hint: "Review attendance",
                  target: "hr" as const,
                },
                {
                  label: "Cancellations",
                  icon: "close-circle-outline",
                  hint: `${cancellations.length} awaiting review`,
                  target: "cancellations" as const,
                },
                {
                  label: "Finances",
                  icon: "cash-outline",
                  hint: "Review financial activity",
                  target: "finances" as const,
                },
              ].map((item) => (
                <Pressable
                  key={item.label}
                  style={[
                    styles.quickCard,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.border,
                      ...themedDepth,
                    },
                  ]}
                  onPress={() => {
                    setScreen(item.target);
                    if (item.target === "hr") void loadHrReport();
                  }}
                >
                  <Animated.View
                    style={[
                      styles.quickIcon,
                      {
                        backgroundColor:
                          themeMode === "light"
                            ? "#fff0df"
                            : "rgba(216,169,40,0.12)",
                        borderRadius: 16,
                        padding: 7,
                        transform: [
                          {
                            scale: bootPulse.interpolate({
                              inputRange: [0, 1],
                              outputRange: [0.99, 1.01],
                            }),
                          },
                        ],
                      },
                    ]}
                  >
                    <Ionicons
                      name={item.icon as any}
                      size={28}
                      color={palette.gold}
                    />
                  </Animated.View>
                  <View style={styles.quickCopy}>
                    <Text style={[styles.quickLabel, { color: palette.text }]}>
                      {item.label}
                    </Text>
                    <Text style={[styles.quickHint, { color: palette.muted }]}>
                      {item.hint}
                    </Text>
                  </View>
                  <Text style={[styles.quickArrow, { color: palette.gold }]}>
                    ›
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              style={[styles.operationsHero, { borderColor: palette.border }]}
              onPress={() => setScreen("orders")}
              accessibilityLabel="Open recent orders"
            >
              <LinearGradient
                colors={
                  themeMode === "dark"
                    ? ["#33250d", "#18150f", "#0d2928"]
                    : ["#ffe6d7", "#fffaf2", "#e5f4df"]
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.heroGradient}
              >
                <View
                  style={[
                    styles.heroGlow,
                    {
                      backgroundColor:
                        themeMode === "light"
                          ? "rgba(255,170,105,0.24)"
                          : "rgba(216,169,40,0.10)",
                    },
                  ]}
                />
                <View
                  style={[
                    styles.heroTrace,
                    styles.heroTraceOne,
                    { backgroundColor: palette.gold },
                  ]}
                />
                <View
                  style={[
                    styles.heroTrace,
                    styles.heroTraceTwo,
                    { backgroundColor: palette.gold },
                  ]}
                />
                <View
                  style={[
                    styles.heroFlowLine,
                    {
                      backgroundColor:
                        themeMode === "light"
                          ? "rgba(194,116,49,0.28)"
                          : "rgba(216,169,40,0.38)",
                    },
                  ]}
                />
                <View style={styles.heroBrandPanel}>
                  <View
                    style={[
                      styles.heroBrandShadow,
                      themeMode === "light" && {
                        backgroundColor: "rgba(107,67,28,0.16)",
                        shadowColor: "#9b5e2e",
                        shadowOpacity: 0.24,
                      },
                    ]}
                  />
                  <Animated.View
                    style={[
                      styles.heroBrandCard,
                      {
                        backgroundColor:
                          themeMode === "light"
                            ? "rgba(255,255,255,0.78)"
                            : "rgba(11,22,21,0.78)",
                        borderColor:
                          themeMode === "light"
                            ? "rgba(229,138,43,0.65)"
                            : "rgba(228,188,72,0.82)",
                        shadowColor:
                          themeMode === "light" ? "#d88337" : "#e1b23a",
                        shadowOpacity: themeMode === "light" ? 0.22 : 0.28,
                        transform: [
                          {
                            scale: bootPulse.interpolate({
                              inputRange: [0, 1],
                              outputRange: [0.98, 1.02],
                            }),
                          },
                        ],
                      },
                    ]}
                  >
                    <Image
                      source={require("./assets/icon-main.png")}
                      style={styles.heroLogo}
                      resizeMode="contain"
                    />
                  </Animated.View>
                </View>
                <View
                  style={[
                    styles.heroNode,
                    styles.heroNodeOne,
                    themeMode === "light" && {
                      backgroundColor: "rgba(255,255,255,0.72)",
                      borderColor: "rgba(229,138,43,0.42)",
                      shadowColor: "#9b5e2e",
                      shadowOpacity: 0.18,
                    },
                  ]}
                >
                  <Ionicons
                    name="receipt-outline"
                    size={19}
                    color={palette.gold}
                  />
                </View>
                <View
                  style={[
                    styles.heroNode,
                    styles.heroNodeTwo,
                    themeMode === "light" && {
                      backgroundColor: "rgba(255,255,255,0.72)",
                      borderColor: "rgba(229,138,43,0.42)",
                      shadowColor: "#9b5e2e",
                      shadowOpacity: 0.18,
                    },
                  ]}
                >
                  <Ionicons
                    name="restaurant-outline"
                    size={19}
                    color={palette.gold}
                  />
                </View>
                <View
                  style={[
                    styles.heroNode,
                    styles.heroNodeThree,
                    themeMode === "light" && {
                      backgroundColor: "rgba(255,255,255,0.72)",
                      borderColor: "rgba(229,138,43,0.42)",
                      shadowColor: "#9b5e2e",
                      shadowOpacity: 0.18,
                    },
                  ]}
                >
                  <Ionicons
                    name="card-outline"
                    size={19}
                    color={palette.gold}
                  />
                </View>
                <View
                  style={[
                    styles.heroNode,
                    styles.heroNodeFour,
                    themeMode === "light" && {
                      backgroundColor: "rgba(255,255,255,0.72)",
                      borderColor: "rgba(229,138,43,0.42)",
                      shadowColor: "#9b5e2e",
                      shadowOpacity: 0.18,
                    },
                  ]}
                >
                  <Ionicons
                    name="bar-chart-outline"
                    size={19}
                    color={palette.gold}
                  />
                </View>
              </LinearGradient>
            </Pressable>
          </>
        )}
        {screen === "orders" && (
          <>
            {!session ? (
              <View style={[styles.card, styles.reportCard, themedCard]}>
                <Text style={[styles.cardTitle, themedCardTitle]}>Register is closed</Text>
                <Text style={[styles.cardText, themedCardText]}>
                  Open a register to view live orders.
                </Text>
              </View>
            ) : (
              <ScrollView style={styles.ordersList} nestedScrollEnabled>
                {(sessionReport?.orders || []).map((order: any) => (
                  <Pressable
                    key={String(order.id)}
                    style={styles.orderRow}
                    onPress={() =>
                      setSelectedOrder(
                        selectedOrder?.id === order.id ? null : order,
                      )
                    }
                  >
                    <Text style={[styles.orderName, { color: palette.text }]}>
                      #{order.session_ticket_number || order.id} ·{" "}
                      {order.table_number || "Walk-in"}
                    </Text>
                    <Text style={[styles.orderMeta, { color: palette.muted }]}>
                      {order.status} · Tap for details
                    </Text>
                    {selectedOrder?.id === order.id && (
                      <Text style={styles.detailText}>
                        Waiter: {order.waiter_name || "Not recorded"}
                        {order.created_at
                          ? `\nCreated: ${order.created_at}`
                          : ""}
                        {order.payment_method
                          ? `\nPayment: ${order.payment_method}`
                          : ""}
                        {order.total
                          ? `\nTotal: ${Number(order.total).toFixed(2)} Br`
                          : ""}
                      </Text>
                    )}
                  </Pressable>
                ))}
                {!sessionReport?.orders?.length && (
                  <Text style={[styles.cardText, themedCardText]}>
                    No orders in this register yet.
                  </Text>
                )}
              </ScrollView>
            )}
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
                    reportSort === "items" && styles.sortButtonActive,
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
                    reportSort === "revenue" && styles.sortButtonActive,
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
                      {item.qty} sold · {Number(item.revenue || 0).toFixed(2)}{" "}
                      Br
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
                        {item.qty} sold · {Number(item.revenue || 0).toFixed(2)}{" "}
                        Br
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
                  <Text style={styles.orderName}>{waiter.name}</Text>
                  <Text style={styles.orderMeta}>
                    {waiter.orders} orders ·{" "}
                    {Number(waiter.revenue || 0).toFixed(2)} Br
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
          <View style={[styles.card, styles.reportCard, themedCard]}>
            <Text style={[styles.cardTitle, themedCardTitle]}>Waiter performance</Text>
            <View style={styles.sortButtons}>
              <Pressable
                style={[
                  styles.sortButton,
                  waiterSort === "orders" && styles.sortButtonActive,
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
                  waiterSort === "revenue" && styles.sortButtonActive,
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
                    {Number(waiter.revenue || 0).toFixed(2)} Br · Tap for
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
          <View style={[styles.card, styles.reportCard, themedCard]}>
            <View style={styles.financeLayout}>
                <View style={[styles.financeSalesWide, themedInset]}>
                <Text style={[styles.financeLabel, { color: palette.muted }]}>Sales</Text>
                <Text style={[styles.financeValue, { color: palette.text }]}>
                  {Number(financeReport?.summary?.revenue || 0).toFixed(2)} Br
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
                    {Number(financeReport?.unpaid_total || 0).toFixed(2)} Br
                  </Text>
                </View>
              </View>
            </View>
            <Text style={styles.sectionLabel}>Payment methods</Text>
            {Object.entries(financeReport?.payment_method_totals || {}).map(
              ([method, amount]) => (
                <View key={method} style={styles.orderRow}>
                  <Text style={styles.orderName}>{method}</Text>
                  <Text style={styles.orderMeta}>
                    {Number(amount || 0).toFixed(2)} Br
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
          <View style={[styles.card, styles.reportCard, themedCard]}>
            <Text style={[styles.cardTitle, themedCardTitle]}>Choose dates</Text>
            <View style={styles.dateFields}>
              <Pressable
                style={styles.dateField}
                onPress={() => setDatePicker("from")}
              >
                <Text style={styles.dateLabel}>From</Text>
                <Text style={styles.dateValue}>{dateKey(salesFrom)}</Text>
              </Pressable>
              <Pressable
                style={styles.dateField}
                onPress={() => setDatePicker("to")}
              >
                <Text style={styles.dateLabel}>To</Text>
                <Text style={styles.dateValue}>{dateKey(salesTo)}</Text>
              </Pressable>
            </View>
            <Pressable
              style={styles.button}
              onPress={() => void loadSelectedSalesDetails()}
            >
              <Text style={styles.buttonText}>View sales</Text>
            </Pressable>
            {salesDetails && (
              <>
                <View style={styles.financeGrid}>
                <View style={[styles.financeTile, themedInset]}>
                    <Text style={[styles.financeLabel, { color: palette.muted }]}>Sales</Text>
                    <Text style={[styles.financeValue, { color: palette.text }]}>
                      {Number(salesDetails.summary?.revenue || 0).toFixed(2)} Br
                    </Text>
                  </View>
                  <View style={[styles.financeTile, themedInset]}>
                    <Text style={[styles.financeLabel, { color: palette.muted }]}>Orders</Text>
                    <Text style={[styles.financeValue, { color: palette.text }]}>
                      {String(salesDetails.summary?.total_tickets || 0)}
                    </Text>
                  </View>
                </View>
                <ScrollView style={styles.ordersList} nestedScrollEnabled>
                  {(salesDetails.orders || []).map((order: any) => (
                    <View key={String(order.id)} style={styles.orderRow}>
                      <Text style={styles.orderName}>
                        #{order.id} · {order.table_number || "Walk-in"}
                      </Text>
                      <Text style={styles.orderMeta}>
                        {order.status} ·{" "}
                        {order.created_at || "Time unavailable"}
                        {order.total
                          ? ` · ${Number(order.total).toFixed(2)} Br`
                          : ""}
                      </Text>
                    </View>
                  ))}
                  {!salesDetails.orders?.length && (
                    <Text style={[styles.cardText, themedCardText]}>
                      No sales found for these dates.
                    </Text>
                  )}
                </ScrollView>
              </>
            )}
          </View>
        )}
        {screen === "sessions" && (
          <View style={[styles.card, themedCard]}>
            <Text style={[styles.cardTitle, themedCardTitle]}>Register sessions</Text>
            {sessions.slice(0, 10).map((item: any) => (
              <View key={String(item.id)} style={styles.orderRow}>
                <Text style={styles.orderName}>
                  {item.status} · {item.cashier_name || "Cashier"}
                </Text>
                <Text style={styles.orderMeta}>
                  {item.opened_at || "Unknown start"}
                  {item.closed_at ? ` · closed ${item.closed_at}` : ""}
                </Text>
              </View>
            ))}
            {!sessions.length && (
              <Text style={[styles.cardText, themedCardText]}>
                No register sessions available.
              </Text>
            )}
          </View>
        )}
        {screen === "hr" && (
          <>
            <View style={styles.pageHeader}>
              <Pressable
                style={styles.reportBack}
                accessibilityLabel="Back home"
                onPress={() => setScreen("home")}
              >
                <Ionicons name="arrow-back" size={23} color={palette.gold} />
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
                      hrPeriod === period && styles.sortButtonActive,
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
            <View style={[styles.card, styles.reportCard, styles.hrAttendanceCard, themedCard]}>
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
                <View style={styles.financeTile}>
                  <Text style={styles.financeLabel}>Present</Text>
                  <Text style={styles.financeValue}>
                    {Number(hrReport?.summary?.present_count || 0)}
                  </Text>
                </View>
                <View style={styles.financeTile}>
                  <Text style={styles.financeLabel}>Absent</Text>
                  <Text style={styles.financeValue}>
                    {Number(hrReport?.summary?.absent_count || 0)}
                  </Text>
                </View>
              </View>
              {hrReport?.records?.length ? (
                <ScrollView style={styles.hrAttendanceList} nestedScrollEnabled>
                  {hrReport.records.map((employee: any) => (
                    <View
                      key={String(employee.employee_id)}
                      style={[styles.orderRow, styles.hrEmployeeRow]}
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
            <Text style={[styles.cardTitle, themedCardTitle]}>Cancellation requests</Text>
            <Text style={[styles.cardText, themedCardText]}>
              Waiter requests awaiting administrator review.
            </Text>
            {cancellations.slice(0, 20).map((entry: any) => {
              const order = entry.order || {};
              const request = entry.request || {};
              return (
                <View key={String(order.id)} style={styles.orderRow}>
                  <View style={styles.requestHeader}>
                    <Ionicons
                      name="close-circle-outline"
                      size={20}
                      color="#d34a4a"
                    />
                    <Text style={styles.orderName}>
                      Ticket #{order.session_ticket_number || order.id}
                    </Text>
                  </View>
                  <Text style={styles.orderMeta}>
                    Table {order.table_number || "Walk-in"} ·{" "}
                    {order.waiter_name || "Waiter"}
                  </Text>
                  <Text style={styles.requestReason}>
                    {request.reason || "No reason supplied"}
                  </Text>
                  <Text style={styles.orderMeta}>
                    {request.requested_at || "Request time unavailable"} ·
                    Awaiting review
                  </Text>
                </View>
              );
            })}
            {!cancellations.length && (
              <Text style={[styles.cardText, themedCardText]}>
                No pending cancellation requests.
              </Text>
            )}
          </View>
        )}
      </ScrollView>
      {screen !== "home" && screen !== "hr" && screen !== "display" && (
        <Pressable
          style={[
            styles.button,
            (screen === "orders" || screen === "waiters") &&
              styles.fixedRefresh,
          ]}
          onPress={() => void loadDashboard()}
        >
          <Text style={styles.buttonText}>Refresh report</Text>
        </Pressable>
      )}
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
              else if (field === "to") setSalesTo(value);
              else {
                setHrDate(value);
                void loadHrReport(value);
              }
            }
          }}
        />
      )}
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
                  {Number(selectedWaiter?.revenue || 0).toFixed(2)} Br served ·{" "}
                  {selectedWaiterAverage.toFixed(2)} Br average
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
                    {order.table_number || "Walk-in"}
                  </Text>
                  <Text style={[styles.orderMeta, { color: palette.muted }]}>
                    {order.status} · {order.created_at || "Time unavailable"}
                    {order.payment_method ? ` · ${order.payment_method}` : ""}
                    {order.total
                      ? ` · ${Number(order.total).toFixed(2)} Br`
                      : ""}
                  </Text>
                  {(order.items || []).map((item: any, index: number) => (
                    <Text
                      key={`${order.id}-${index}`}
                      style={[styles.modalItem, { color: palette.muted }]}
                    >
                      {item.qty}× {item.name} ·{" "}
                      {Number(item.price || 0).toFixed(2)} Br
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
    </SafeAreaView>
  );
}

function Metric({
  size = "normal",
  icon,
  label,
  value,
  pulse,
  palette,
  onPress,
}: {
  size?: "wide" | "top" | "normal";
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  pulse: Animated.Value;
  onPress?: () => void;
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
      <Animated.View
        style={[
          styles.metricIcon,
          size === "top" && styles.metricIconCompact,
          {
            transform: [
              {
                scale: pulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.99, 1.01],
                }),
              },
            ],
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={size === "top" ? 27 : 32}
          color={palette.gold}
        />
      </Animated.View>
      <View
        style={[styles.metricCopy, size === "top" && styles.metricCopyCompact]}
      >
        <Text
          style={[
            styles.metricLabel,
            size === "top" && styles.metricLabelCompact,
            { color: palette.muted },
          ]}
        >
          {label}
        </Text>
        <Text
          style={[
            styles.metricValue,
            size === "top" && styles.metricValueCompact,
            { color: palette.text },
          ]}
        >
          {value}
        </Text>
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
          backgroundColor: palette.surface,
          borderColor: palette.border,
          shadowColor: palette.gold,
          shadowOpacity: 0.14,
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
          backgroundColor: palette.surface,
          borderColor: palette.border,
          shadowColor: palette.gold,
          shadowOpacity: 0.14,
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

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#17130b" },
  bootLoader: { flex: 1 },
  splash: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  splashTrace: { position: "absolute", height: 1, width: 110, opacity: 0.22 },
  traceTop: { top: "29%", left: "7%", transform: [{ rotate: "-28deg" }] },
  traceBottom: {
    bottom: "29%",
    right: "7%",
    transform: [{ rotate: "-28deg" }],
  },
  splashIcon: { position: "absolute", fontSize: 25, fontWeight: "700" },
  splashLogo: { width: 235, height: 235 },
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
  headerLogo: { width: 48, height: 48, marginRight: 12 },
  brandTitle: {
    color: "#fff8e6",
    fontSize: 27,
    fontWeight: "900",
    letterSpacing: 1,
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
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
    borderRadius: 16,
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
    borderRadius: 18,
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
    backgroundColor: "#d8a928",
    borderRadius: 14,
    marginTop: 14,
    paddingVertical: 15,
    alignItems: "center",
  },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: "#17130b", fontSize: 16, fontWeight: "900" },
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
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  signOutText: { fontSize: 13, fontWeight: "900" },
  backButton: { alignSelf: "flex-start", marginTop: 24, paddingVertical: 8 },
  backText: { color: "#d8a928", fontSize: 14, fontWeight: "900" },
  pageHeader: {
    marginTop: 5,
    marginBottom: 2,
    flexDirection: "row",
    alignItems: "center",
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
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  ordersHeaderTitle: { fontSize: 25, fontWeight: "900", marginLeft: 8 },
  ordersList: { maxHeight: 560 },
  displayScreen: { flex: 1, minHeight: 420 },
  displayContainer: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, flexGrow: 1 },
  displayTopBar: { height: "10%", minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "rgba(216,169,40,0.32)", paddingHorizontal: 8 },
  displayBody: { flex: 1, flexDirection: "row", minHeight: 360, paddingTop: 8 },
  displayStations: { width: "20%", paddingVertical: 8, paddingHorizontal: 6, borderRightWidth: 1, borderRightColor: "rgba(216,169,40,0.24)", gap: 8 },
  displayStation: { minHeight: 60, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 9, alignItems: "center", justifyContent: "center", gap: 5 },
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
  displayOrders: { paddingVertical: 12, paddingHorizontal: 4, width: "100%" },
  displayGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10 },
  displayTicket: { width: "19%", minHeight: 130, borderWidth: 1, borderLeftWidth: 4, borderRadius: 12, padding: 10, backgroundColor: "rgba(24,28,26,0.94)", shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 8, elevation: 2 },
  displayTicketTitle: { fontSize: 15, fontWeight: "900", letterSpacing: 0.4 },
  displayTicketStatus: { fontSize: 9, fontWeight: "900", textTransform: "uppercase", marginTop: 4, marginBottom: 10, letterSpacing: 0.5 },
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
  sortButtonActive: { backgroundColor: "#d8a928" },
  sortText: { color: "#c7bda7", fontSize: 12, fontWeight: "800" },
  sortTextActive: { color: "#17130b" },
  openLink: {
    color: "#d8a928",
    fontSize: 13,
    fontWeight: "900",
    marginTop: 16,
  },
  loader: { marginTop: 22 },
  tabs: { flexDirection: "row", gap: 8, marginTop: 24 },
  tab: {
    borderColor: "#5b4515",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  tabActive: { backgroundColor: "#d8a928" },
  tabText: {
    color: "#c7bda7",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "capitalize",
  },
  tabTextActive: { color: "#17130b" },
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
    borderRadius: 16,
    padding: 14,
    width: "47%",
    minHeight: 78,
    flexDirection: "row",
    alignItems: "center",
  },
  quickIcon: { width: 34, alignItems: "center", justifyContent: "center" },
  quickCopy: { flex: 1, marginLeft: 10 },
  quickLabel: { color: "#fff8e6", fontSize: 15, fontWeight: "900" },
  quickHint: { color: "#b8aa90", fontSize: 12, marginTop: 7 },
  quickArrow: {
    color: "#d8a928",
    fontSize: 22,
    fontWeight: "800",
    position: "absolute",
    right: 14,
    bottom: 10,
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
    borderRadius: 14,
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
    borderRadius: 14,
    padding: 14,
    width: "47%",
    minHeight: 92,
    flexDirection: "row",
    alignItems: "center",
  },
  metricWide: { width: "63%" },
  metricTop: { width: "31%", paddingHorizontal: 10 },
  metricIcon: { width: 36, alignItems: "center", justifyContent: "center" },
  metricIconCompact: { width: 27 },
  metricCopy: { flex: 1, marginLeft: 10, minWidth: 0 },
  metricCopyCompact: { marginLeft: 6 },
  metricLabel: { color: "#a99c82", fontSize: 13, fontWeight: "800" },
  metricValue: {
    color: "#fff8e6",
    fontSize: 23,
    fontWeight: "900",
    marginTop: 5,
  },
  metricLabelCompact: { fontSize: 11 },
  metricValueCompact: { fontSize: 18, marginTop: 4 },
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
  financeLayout: { flexDirection: "row", gap: 10, marginTop: 16 },
  financeSalesWide: {
    flex: 2,
    backgroundColor: "#2b2110",
    borderRadius: 12,
    padding: 16,
    justifyContent: "center",
    minHeight: 150,
  },
  financeStack: { flex: 1, gap: 10 },
  financeTile: {
    flex: 1,
    backgroundColor: "#2b2110",
    borderRadius: 12,
    padding: 13,
  },
  financeLabel: { color: "#c7bda7", fontSize: 12, fontWeight: "800" },
  financeValue: {
    color: "#fff8e6",
    fontSize: 20,
    fontWeight: "900",
    marginTop: 5,
  },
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
