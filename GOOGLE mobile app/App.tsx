import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { WebView } from "react-native-webview";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import * as LocalAuthentication from "expo-local-authentication";
import { Ionicons } from "@expo/vector-icons";
import {
  ApiError,
  decideCancellation,
  getPosWebSocketUrl,
  getKdsWebSocketUrl,
  loadAdminSnapshot,
  loadLatestSessionReport,
  loadCancellationHistory,
  loadCancellationRequests,
  loadHrData,
  loadKitchenOrders,
  loadPeriodReport,
  loadPosSessionReport,
  loadSalesDetails,
  loginWithPin,
  reconcileBankTransaction,
  updateKitchenItemStatus,
} from "./src/api/client";
import type {
  AdminSnapshot,
  ErpOrder,
  GroupedBankEvent,
  ReportPeriod,
  ScreenKey,
} from "./src/types/erp";
import { storage } from "./src/utils/storage";
import { formatTime, groupBankEvents, isActiveKitchenStatus } from "./src/utils/business";
import { buildLiveAlerts } from "./src/utils/alerts";
import { getPalette, RADIUS, SPACING, type ThemeMode } from "./src/theme";
import { BottomNav } from "./src/components/BottomNav";
import { OrderDetailSheet } from "./src/components/OrderDetailSheet";
import { StatusBanner } from "./src/components/ui";
import { SignInScreen } from "./src/screens/SignInScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { OrdersScreen } from "./src/screens/OrdersScreen";
import { BanksScreen } from "./src/screens/BanksScreen";
import { KdsScreen } from "./src/screens/KdsScreen";
import { MoreScreen } from "./src/screens/MoreScreen";
import { CancellationsScreen } from "./src/screens/CancellationsScreen";
import { WaitersScreen } from "./src/screens/WaitersScreen";
import { SessionsScreen } from "./src/screens/SessionsScreen";
import { FinancesScreen } from "./src/screens/FinancesScreen";
import { FoodBeverageScreen } from "./src/screens/FoodBeverageScreen";
import { SalesDetailsScreen } from "./src/screens/SalesDetailsScreen";
import { HrScreen } from "./src/screens/HrScreen";
import { AlertsScreen } from "./src/screens/AlertsScreen";
import { MessagesScreen } from "./src/screens/MessagesScreen";
import { InventoryScreen } from "./src/screens/InventoryScreen";
import { loadingHtml } from "./src/screens/loadingHtml";

function BrandedSplash({ onDone }: { onDone: () => void }) {
  const finished = useRef(false);
  return (
    <View style={styles.splash}>
      <StatusBar barStyle="light-content" />
      <WebView
        originWhitelist={["*"]}
        source={{ html: loadingHtml }}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        onMessage={(event) => {
          if (event.nativeEvent.data === "splash:done" && !finished.current) {
            finished.current = true;
            onDone();
          }
        }}
        style={styles.splashWebView}
      />
    </View>
  );
}

const SCREEN_TITLES: Record<ScreenKey, string> = {
  home: "MEEKA'S Admin",
  orders: "Orders",
  banks: "Bank Checks",
  kds: "Kitchen Display",
  more: "More",
  waiters: "Waiters",
  cancellations: "Cancellations",
  sessions: "Cash Sessions",
  finances: "Finances",
  foodBeverage: "F&B Performance",
  salesDetails: "Sales Details",
  hr: "HR & Attendance",
  alerts: "Alerts",
  messages: "Messages",
  inventory: "Inventory",
};

const PRIMARY_TABS: ScreenKey[] = ["home", "orders", "banks", "kds", "more"];

function AdminAppShell() {
  const insets = useSafeAreaInsets();
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const palette = useMemo(() => getPalette(themeMode), [themeMode]);

  const [booting, setBooting] = useState(true);
  const [splashDone, setSplashDone] = useState(false);
  const [savedToken, setSavedToken] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [biometricAvailable, setBiometricAvailable] = useState(false);

  const [pin, setPin] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [screen, setScreen] = useState<ScreenKey>("home");
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const snapshotRef = useRef<AdminSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const snapshotRequestSequence = useRef(0);
  const snapshotRefreshInFlight = useRef<Promise<void> | null>(null);
  const cancellationRevision = useRef(0);
  const cancellationLoadSequence = useRef(0);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [selectedOrder, setSelectedOrder] = useState<ErpOrder | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "danger" } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((text: string, tone: "ok" | "danger" = "ok") => {
    setToast({ text, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  // Hide clunky desktop scrollbars inside the web phone preview so scrolling feels native
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const styleId = "meekas-mobile-no-scrollbar";
    if (document.getElementById(styleId)) return;
    const style = document.createElement("style");
    style.id = styleId;
    style.textContent = `
      * { scrollbar-width: none; -ms-overflow-style: none; }
      *::-webkit-scrollbar { display: none; width: 0; height: 0; }
      html, body, #root { -webkit-font-smoothing: antialiased; }
    `;
    document.head.appendChild(style);
  }, []);

  // Fast boot: restore theme + check stored token + biometric capability
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [storedTheme, storedToken] = await Promise.all([
          storage.getTheme(),
          storage.getToken(),
        ]);
        if (!mounted) return;
        if (storedTheme === "dark" || storedTheme === "light") {
          setThemeMode(storedTheme);
        }
        if (storedToken) {
          setSavedToken(storedToken);
          if (Platform.OS !== "web") {
            const hasHw = await LocalAuthentication.hasHardwareAsync().catch(() => false);
            const enrolled = hasHw
              ? await LocalAuthentication.isEnrolledAsync().catch(() => false)
              : false;
            if (mounted) setBiometricAvailable(enrolled);
          }
          // Keep the saved credential for biometric unlock, but require the PIN screen
          // after every branded startup instead of restoring directly into the workspace.
        }
      } finally {
        if (mounted) setBooting(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleSignOut = useCallback(async () => {
    await storage.clearToken();
    setToken(null);
    setSavedToken(null);
    setSnapshot(null);
    setPin("");
    setAuthError(null);
    setScreen("home");
    setSelectedOrder(null);
  }, []);

  const refreshSnapshot = useCallback(
    (isPull = false): Promise<void> => {
      if (!token) return Promise.resolve();
      if (snapshotRefreshInFlight.current) {
        if (isPull) setRefreshing(true);
        return snapshotRefreshInFlight.current;
      }
      const requestSequence = ++snapshotRequestSequence.current;
      const cancellationVersion = cancellationRevision.current;
      if (isPull) setRefreshing(true);
      else setLoadingSnapshot(true);

      let refreshTask: Promise<void>;
      refreshTask = (async () => {
        try {
          const next = await loadAdminSnapshot({ token }, snapshotRef.current || undefined);
          if (requestSequence === snapshotRequestSequence.current) {
            setSnapshot((current) => ({
              ...next,
              cancellations: cancellationVersion === cancellationRevision.current
                ? next.cancellations
                : current?.cancellations || next.cancellations,
            }));
            if (next.syncWarnings?.length) {
              setSyncError(`Some data could not refresh (${next.syncWarnings.join(", ")}). Showing the last available data.`);
            } else {
              setLastUpdated(new Date());
              setSyncError(null);
            }
            void loadLatestSessionReport({ token }, next.session, next.sessions)
              .then((sessionReport) => {
                if (requestSequence === snapshotRequestSequence.current) {
                  setSnapshot((current) => current ? { ...current, sessionReport } : current);
                }
              })
              .catch(() => {
                if (requestSequence === snapshotRequestSequence.current) {
                  setSyncError("Session report could not refresh. Showing the last available data.");
                }
              });
          }
        } catch (err) {
          if (requestSequence !== snapshotRequestSequence.current) return;
          if (err instanceof ApiError && err.status === 401) {
            showToast("Session expired. Please sign in again.", "danger");
            await handleSignOut();
            return;
          }
          setSyncError(err instanceof Error ? err.message : "Could not reach ERP server.");
        } finally {
          if (requestSequence === snapshotRequestSequence.current) {
            setLoadingSnapshot(false);
            setRefreshing(false);
          }
          if (snapshotRefreshInFlight.current === refreshTask) {
            snapshotRefreshInFlight.current = null;
          }
        }
      })();
      snapshotRefreshInFlight.current = refreshTask;
      return refreshTask;
    },
    [handleSignOut, showToast, token]
  );

  useEffect(() => {
    if (!token) return;
    refreshSnapshot(false);
    const pollId = setInterval(() => {
      refreshSnapshot(false);
    }, 30000);
    return () => clearInterval(pollId);
  }, [refreshSnapshot, token]);

  // Isolated WebSocket connection for real-time KDS updates with auto-reconnect
  useEffect(() => {
    if (!token) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByUser = false;

    const connect = () => {
      if (closedByUser) return;
      try {
        ws = new WebSocket(getKdsWebSocketUrl(token));
        ws.onopen = () => {
          if (!closedByUser) setWsConnected(true);
        };
        ws.onmessage = () => {
          if (closedByUser) return;
          loadKitchenOrders({ token })
            .then((orders) => {
              setSnapshot((prev) => (prev ? { ...prev, kitchenOrders: orders } : prev));
            })
            .catch(() => {});
        };
        ws.onerror = () => {
          if (!closedByUser) setWsConnected(false);
        };
        ws.onclose = () => {
          if (closedByUser) return;
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 5000);
        };
      } catch {
        setWsConnected(false);
        reconnectTimer = setTimeout(connect, 5000);
      }
    };

    connect();
    return () => {
      closedByUser = true;
      setWsConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [token]);

  // Keep cancellation review synchronized with the ERP while its screen is open.
  useEffect(() => {
    if (!token || screen !== "cancellations") return;
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const refreshCancellations = async () => {
      const requestSequence = ++cancellationLoadSequence.current;
      try {
        const cancellations = await loadCancellationRequests({ token });
        if (!active || requestSequence !== cancellationLoadSequence.current) return;
        cancellationRevision.current += 1;
        setSnapshot((current) => current ? { ...current, cancellations } : current);
      } catch {
        // Keep the current list visible during a transient outage; retry via poll/reconnect.
      }
    };

    const connect = () => {
      if (!active) return;
      try {
        socket = new WebSocket(getPosWebSocketUrl(token));
        socket.onmessage = (event) => {
          try {
            const message = JSON.parse(String(event.data || "{}"));
            if (["CANCELLATION_REQUESTED", "CANCELLATION_DECIDED"].includes(String(message.event || ""))) {
              void refreshCancellations();
            }
          } catch {
            // Ignore unrelated or malformed POS socket messages.
          }
        };
        socket.onclose = () => {
          if (active) reconnectTimer = setTimeout(connect, 4000);
        };
        socket.onerror = () => socket?.close();
      } catch {
        if (active) reconnectTimer = setTimeout(connect, 4000);
      }
    };

    void refreshCancellations();
    connect();
    const pollId = setInterval(() => void refreshCancellations(), 20000);
    return () => {
      active = false;
      clearInterval(pollId);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [screen, token]);

  // Android hardware Back button navigation stack
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selectedOrder) {
        setSelectedOrder(null);
        return true;
      }
      if (screen !== "home") {
        setScreen(PRIMARY_TABS.includes(screen) ? "home" : "more");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [screen, selectedOrder]);

  const handlePinSubmit = useCallback(async (completedPin: string) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const res = await loginWithPin(completedPin);
      if (!res.access_token) throw new Error("Missing access token");
      await storage.setToken(res.access_token);
      setSavedToken(res.access_token);
      setToken(res.access_token);
      setPin("");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Invalid PIN. Please try again.");
      setPin("");
    } finally {
      setSigningIn(false);
    }
  }, []);

  const handleBiometricUnlock = useCallback(async () => {
    if (!savedToken) return;
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: "Unlock MEEKA'S Admin",
      fallbackLabel: "Use PIN",
    });
    if (result.success) {
      setToken(savedToken);
      setAuthError(null);
    }
  }, [savedToken]);

  const handleToggleTheme = useCallback(async () => {
    const next: ThemeMode = themeMode === "dark" ? "light" : "dark";
    setThemeMode(next);
    await storage.setTheme(next);
  }, [themeMode]);

  const handleReconcileBank = useCallback(
    async (event: GroupedBankEvent, action: "verify" | "not-received", note: string) => {
      if (!token) return;
      const previous = snapshot;
      const nextStatus = action === "verify" ? "received" : "not_received";
      const ids = new Set(event.payment_ids);

      // Optimistic update across every ticket row linked to this bank transfer event
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              transactions: prev.transactions.map((tx) =>
                ids.has(Number(tx.id))
                  ? { ...tx, bank_reconciliation_status: nextStatus }
                  : tx
              ),
            }
          : prev
      );

      try {
        await Promise.all(
          event.payment_ids.map((paymentId) =>
            reconcileBankTransaction({ token }, paymentId, action, note)
          )
        );
        showToast(
          action === "verify" ? "Bank transfer verified" : "Marked as not received",
          "ok"
        );
        await refreshSnapshot(false);
      } catch (err) {
        if (previous) setSnapshot(previous);
        showToast(
          err instanceof Error ? err.message : "Could not update transfer status",
          "danger"
        );
        throw err;
      }
    },
    [refreshSnapshot, showToast, snapshot, token]
  );

  const handleDecideCancellation = useCallback(
    async (requestId: string, approve: boolean, note: string) => {
      if (!token) return;
      try {
        await decideCancellation({ token }, requestId, approve, note);
        cancellationLoadSequence.current += 1;
        cancellationRevision.current += 1;
        setSnapshot((current) => current ? {
          ...current,
          cancellations: current.cancellations.filter((request) => String(request.id) !== String(requestId)),
        } : current);
        try {
          const requestSequence = ++cancellationLoadSequence.current;
          const refreshedCancellations = await loadCancellationRequests({ token });
          if (requestSequence === cancellationLoadSequence.current) {
            cancellationRevision.current += 1;
            setSnapshot((current) => current ? { ...current, cancellations: refreshedCancellations } : current);
          }
          showToast(approve ? "Cancellation approved" : "Cancellation rejected", "ok");
        } catch {
          showToast("Decision saved. Pull to refresh the cancellation list.", "danger");
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : "Could not save cancellation decision",
          "danger"
        );
        throw err;
      }
    },
    [showToast, token]
  );

  const handleAdvanceKds = useCallback(
    async (order: ErpOrder, status: string) => {
      if (!token) return;
      try {
        const kitchenItems = (order.items || []).map((item, index) => ({ item, index }))
          .filter(({ item }) =>
            !item.is_cancelled && String(item.display_category || "kitchen").trim().toLowerCase() === "kitchen"
          );
        const rank: Record<string, number> = { queued: 0, preparing: 1, ready: 2, completed: 3 };
        for (const { item, index } of kitchenItems) {
          const itemStatus = String(item.status || "queued").trim().toLowerCase();
          if ((rank[itemStatus] ?? 0) >= (rank[status] ?? Number.MAX_SAFE_INTEGER)) continue;
          await updateKitchenItemStatus(
            { token },
            order.id,
            Number.isInteger(item.kds_item_index) ? item.kds_item_index! : index,
            status
          );
        }
        showToast(`Order marked ${status}`, "ok");
        const orders = await loadKitchenOrders({ token });
        setSnapshot((prev) => (prev ? { ...prev, kitchenOrders: orders } : prev));
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : "Could not update kitchen status",
          "danger"
        );
      }
    },
    [showToast, token]
  );

  // Derived badge counts
  const pendingBankCount = useMemo(
    () =>
      groupBankEvents(
        snapshot?.session?.id
          ? (snapshot?.transactions || []).filter(
              (transaction) => String(transaction.session_id || "") === String(snapshot.session?.id)
            )
          : []
      ).filter(
        (e) => e.method.toLowerCase() !== "cash" && e.reconciliation_status === "pending"
      ).length,
    [snapshot?.transactions, snapshot?.session?.id]
  );

  const pendingCancelCount = useMemo(
    () =>
      (snapshot?.cancellations || []).filter(
        (c) => String(c.status || "pending").toLowerCase() === "pending"
      ).length,
    [snapshot?.cancellations]
  );

  const activeKdsCount = useMemo(
    () => (snapshot?.kitchenOrders || []).filter((o) => isActiveKitchenStatus(o.status)).length,
    [snapshot?.kitchenOrders]
  );

  const activeAlertCount = useMemo(
    () => buildLiveAlerts({
      cancellations: snapshot?.cancellations || [],
      transactions: snapshot?.transactions || [],
      activeSessionId: snapshot?.session?.id,
      inventory: snapshot?.inventory || null,
    }).length,
    [snapshot?.cancellations, snapshot?.transactions, snapshot?.session?.id, snapshot?.inventory]
  );

  const allOrders = useMemo(() => {
    // Orders history spans sessions; the active-session report is only for
    // current shift operations and would hide the previous six days.
    return snapshot?.report?.orders || snapshot?.report?.recent_orders || [];
  }, [snapshot?.report?.orders, snapshot?.report?.recent_orders]);

  const isSecondaryScreen = !PRIMARY_TABS.includes(screen);

  if (booting || !splashDone) {
    return <BrandedSplash onDone={() => setSplashDone(true)} />;
  }

  if (!token) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={["top", "bottom"]}>
        <StatusBar
          barStyle={themeMode === "dark" ? "light-content" : "dark-content"}
        />
        <SignInScreen
          palette={palette}
          themeMode={themeMode}
          pin={pin}
          loading={signingIn}
          error={authError}
          biometricAvailable={Boolean(savedToken && biometricAvailable)}
          onChangePin={(next) => {
            setAuthError(null);
            setPin(next);
          }}
          onSubmitPin={handlePinSubmit}
          onBiometricUnlock={handleBiometricUnlock}
          onToggleTheme={handleToggleTheme}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={["top"]}>
      <StatusBar
        barStyle={themeMode === "dark" ? "light-content" : "dark-content"}
      />

      <View
        style={[
          styles.header,
          { backgroundColor: palette.surface, borderBottomColor: palette.border },
        ]}
      >
        <View style={styles.headerLeft}>
          {isSecondaryScreen ? (
            <Pressable
              onPress={() => setScreen("more")}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Back to More"
              style={styles.headerIconBtn}
            >
              <Ionicons name="arrow-back" size={22} color={palette.text} />
            </Pressable>
          ) : null}
          <Text style={[styles.headerTitle, { color: palette.text }]} numberOfLines={1}>
            {SCREEN_TITLES[screen]}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={() => refreshSnapshot(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Refresh data"
            style={styles.headerIconBtn}
          >
            <Ionicons name="refresh" size={20} color={palette.muted} />
          </Pressable>
          <Pressable
            onPress={handleToggleTheme}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Toggle light or dark mode"
            style={styles.headerIconBtn}
          >
            <Ionicons
              name={themeMode === "dark" ? "sunny-outline" : "moon-outline"}
              size={20}
              color={palette.muted}
            />
          </Pressable>
        </View>
      </View>

      {syncError ? (
        <View style={styles.errorBannerWrap}>
          <StatusBanner
            palette={palette}
            tone="danger"
            icon="cloud-offline-outline"
            text={
              lastUpdated
                ? `Offline · Showing data from ${formatTime(lastUpdated.toISOString())}`
                : syncError
            }
            actionLabel="Retry"
            onAction={() => refreshSnapshot(true)}
          />
        </View>
      ) : null}

      <View style={styles.body}>
        {screen === "home" ? (
          <HomeScreen
            palette={palette}
            snapshot={snapshot}
            loading={loadingSnapshot}
            refreshing={refreshing}
            activeAlertCount={activeAlertCount}
            onRefresh={() => refreshSnapshot(true)}
            onNavigate={setScreen}
          />
        ) : null}

        {screen === "orders" ? (
          <OrdersScreen
            palette={palette}
            orders={allOrders}
            refreshing={refreshing}
            onRefresh={() => refreshSnapshot(true)}
            onSelectOrder={setSelectedOrder}
          />
        ) : null}

        {screen === "banks" ? (
          <BanksScreen
            palette={palette}
            transactions={snapshot?.transactions || []}
            activeSessionId={snapshot?.session?.id}
            latestSessionId={[...(snapshot?.sessions || [])]
              .sort((a, b) => new Date(b.opened_at || 0).getTime() - new Date(a.opened_at || 0).getTime())[0]?.id}
            cashCollected={snapshot?.sessionReport?.cash_control.cash_sales || 0}
            bottomInset={insets.bottom}
            refreshing={refreshing}
            onRefresh={() => refreshSnapshot(true)}
            onReconcile={handleReconcileBank}
          />
        ) : null}

        {screen === "kds" ? (
          <KdsScreen
            palette={palette}
            orders={snapshot?.kitchenOrders || []}
            wsConnected={wsConnected}
            refreshing={refreshing}
            onRefresh={() => refreshSnapshot(true)}
            onAdvanceStatus={handleAdvanceKds}
          />
        ) : null}

        {screen === "more" ? (
          <MoreScreen
            palette={palette}
            themeMode={themeMode}
            pendingCancels={pendingCancelCount}
            activeAlerts={activeAlertCount}
            unreadMessages={(snapshot?.conversations || []).reduce((sum, conversation) => sum + Number(conversation.unread_count || 0), 0)}
            onNavigate={setScreen}
            onToggleTheme={handleToggleTheme}
            onSignOut={handleSignOut}
          />
        ) : null}

        {screen === "cancellations" ? (
          <CancellationsScreen
            palette={palette}
            pendingRequests={snapshot?.cancellations || []}
            refreshing={refreshing}
            onRefresh={() => refreshSnapshot(true)}
            onLoadHistory={() => loadCancellationHistory({ token }, 7)}
            onDecide={handleDecideCancellation}
          />
        ) : null}

        {screen === "waiters" ? (
          <WaitersScreen
            palette={palette}
            initialReport={snapshot?.waiterReport}
            onLoadPeriod={(period: ReportPeriod) => loadPeriodReport({ token }, period)}
          />
        ) : null}

        {screen === "sessions" ? (
          <SessionsScreen
            palette={palette}
            sessions={snapshot?.sessions || []}
            refreshing={refreshing}
            onRefresh={() => refreshSnapshot(true)}
            onLoadReport={(sessionId) => loadPosSessionReport({ token }, sessionId)}
          />
        ) : null}

        {screen === "finances" ? (
          <FinancesScreen
            palette={palette}
            onLoadPeriod={(period: ReportPeriod) => loadPeriodReport({ token }, period)}
          />
        ) : null}

        {screen === "foodBeverage" ? (
          <FoodBeverageScreen
            palette={palette}
            onLoadPeriod={(period: ReportPeriod) => loadPeriodReport({ token }, period)}
          />
        ) : null}

        {screen === "salesDetails" ? (
          <SalesDetailsScreen
            palette={palette}
            onLoadRange={(fromDate, toDate) => loadSalesDetails({ token }, fromDate, toDate)}
            onSelectOrder={setSelectedOrder}
          />
        ) : null}

        {screen === "inventory" ? (
          <InventoryScreen palette={palette} report={snapshot?.inventory || null} />
        ) : null}

        {screen === "hr" ? (
          <HrScreen
            palette={palette}
            onLoadHr={(period: ReportPeriod) => loadHrData({ token }, period)}
          />
        ) : null}

        {screen === "alerts" ? (
          <AlertsScreen
            palette={palette}
            notifications={snapshot?.notifications || []}
            cancellations={snapshot?.cancellations || []}
            transactions={snapshot?.transactions || []}
            activeSessionId={snapshot?.session?.id}
            inventory={snapshot?.inventory || null}
            refreshing={refreshing}
            onRefresh={() => refreshSnapshot(true)}
            onNavigate={setScreen}
          />
        ) : null}

        {screen === "messages" ? <MessagesScreen palette={palette} token={token} /> : null}
      </View>

      {toast ? (
        <View
          pointerEvents="none"
          style={[
            styles.toast,
            {
              backgroundColor: toast.tone === "ok" ? palette.ok : palette.danger,
              bottom: Math.max(insets.bottom, 8) + 74,
            },
          ]}
        >
          <Text style={styles.toastText}>{toast.text}</Text>
        </View>
      ) : null}

      <BottomNav
        palette={palette}
        activeScreen={screen}
        pendingBanks={pendingBankCount}
        pendingCancels={pendingCancelCount}
        activeKds={activeKdsCount}
        bottomInset={insets.bottom}
        onSelect={setScreen}
      />

      <OrderDetailSheet
        palette={palette}
        order={selectedOrder}
        onClose={() => setSelectedOrder(null)}
      />
    </SafeAreaView>
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: "#F6F4F0",
            padding: 24,
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
          }}
        >
          <Text style={{ fontSize: 18, fontWeight: "700", color: "#B91C1C" }}>
            App crashed while rendering
          </Text>
          <Text style={{ fontSize: 13, color: "#1C1814", textAlign: "center" }}>
            {this.state.error.message}
          </Text>
          <Pressable
            onPress={() => this.setState({ error: null })}
            style={{
              backgroundColor: "#9A6B06",
              paddingHorizontal: 18,
              paddingVertical: 10,
              borderRadius: 10,
            }}
          >
            <Text style={{ color: "#FFFFFF", fontWeight: "700" }}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
        <AdminAppShell />
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  boot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  splash: { flex: 1, backgroundColor: "#1F100A" },
  splashWebView: { flex: 1, backgroundColor: "#1F100A" },
  header: {
    minHeight: 56,
    paddingHorizontal: SPACING.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  errorBannerWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  body: {
    flex: 1,
  },
  toast: {
    position: "absolute",
    left: SPACING.lg,
    right: SPACING.lg,
    paddingVertical: 12,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
  },
  toastText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});
