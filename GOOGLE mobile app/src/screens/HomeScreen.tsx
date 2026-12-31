import React from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AdminSnapshot, ScreenKey } from "../types/erp";
import {
  formatCurrency,
  formatTime,
  groupBankEvents,
  isActiveKitchenStatus,
} from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";

interface QuickLink {
  key: ScreenKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  badge?: number;
}

export function HomeScreen({
  palette,
  snapshot,
  loading,
  refreshing,
  activeAlertCount,
  onRefresh,
  onNavigate,
}: {
  palette: Palette;
  snapshot: AdminSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  activeAlertCount: number;
  onRefresh: () => void;
  onNavigate: (screen: ScreenKey) => void;
}) {
  const activeSession = snapshot?.session || null;
  const reportSession = snapshot?.sessionReport?.session || activeSession;
  const isPreviousSession = !activeSession && Boolean(reportSession);
  const sessionSummary = snapshot?.sessionReport?.summary || {};
  const liveRevenue = Number(sessionSummary.revenue || 0);
  const liveTickets = Number(sessionSummary.total_tickets || 0);
  const liveAvgTicket = Number(sessionSummary.average_ticket || 0);
  const liveOpenTickets = Number(sessionSummary.open_tickets || 0);
  const ongoingBalance = activeSession
    ? (snapshot?.sessionReport?.orders || []).reduce((sum, order) => {
        const status = String(order.status || "").toLowerCase();
        if (["cancelled", "canceled", "void", "voided"].includes(status)) return sum;
        const balance = Number(
          order.balance_due ?? Math.max(0, Number(order.total || 0) - Number(order.paid_total || 0))
        );
        return sum + (Number.isFinite(balance) && balance > 0 ? balance : 0);
      }, 0)
    : 0;

  const activeKdsCount = (snapshot?.kitchenOrders || []).filter((o) =>
    isActiveKitchenStatus(o.status)
  ).length;

  const activeSessionId = String(activeSession?.id || "");
  const activeSessionPayments = activeSessionId
    ? (snapshot?.transactions || []).filter(
        (transaction) => String(transaction.session_id || "") === activeSessionId
      )
    : [];
  const groupedBanks = groupBankEvents(activeSessionPayments);
  const pendingBankEvents = groupedBanks.filter(
    (e) => e.method.toLowerCase() !== "cash" && e.reconciliation_status === "pending"
  );
  const pendingBankTotal = pendingBankEvents.reduce((sum, e) => sum + e.received_amount, 0);

  const pendingCancels = (snapshot?.cancellations || []).filter(
    (c) => String(c.status || "pending").toLowerCase() === "pending"
  );
  const unreadMessages = (snapshot?.conversations || []).reduce((sum, conversation) => sum + Number(conversation.unread_count || 0), 0);

  const needsAction = pendingCancels.length > 0 || pendingBankEvents.length > 0;

  const quickLinks: QuickLink[] = [
    { key: "waiters", label: "Waiters", icon: "people-outline" },
    { key: "sessions", label: "Sessions", icon: "cash-outline" },
    { key: "finances", label: "Finances", icon: "stats-chart-outline" },
    { key: "salesDetails", label: "Sales", icon: "calendar-outline" },
    { key: "hr", label: "HR", icon: "id-card-outline" },
    { key: "alerts", label: "Alerts", icon: "notifications-outline", badge: activeAlertCount },
  ];

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={palette.accent}
          colors={[palette.accent]}
        />
      }
      showsVerticalScrollIndicator={false}
    >
      {/* Compact Register Status Strip */}
      <Pressable
        onPress={() => onNavigate("sessions")}
        accessibilityRole="button"
        style={[
          styles.statusStrip,
          { backgroundColor: activeSession ? palette.okSoft : isPreviousSession ? palette.surfaceAlt : palette.warnSoft },
        ]}
      >
        <View style={[styles.statusDot, { backgroundColor: activeSession ? palette.ok : isPreviousSession ? palette.accent : palette.warn }]} />
        <Text
          style={[styles.statusText, { color: activeSession ? palette.ok : isPreviousSession ? palette.accent : palette.warn }]}
          numberOfLines={1}
        >
          {activeSession
            ? `Register open · ${activeSession.display_name || activeSession.register_name || "Main"} since ${formatTime(activeSession.opened_at)}`
            : isPreviousSession
              ? `Last session · ${reportSession?.display_name || reportSession?.register_name || "Main"} · ${formatTime(reportSession?.opened_at)}`
            : loading && !snapshot
              ? "Connecting to live register…"
              : "Register closed · Open a shift for live totals"}
        </Text>
        <Ionicons
          name="chevron-forward"
          size={15}
          color={activeSession ? palette.ok : isPreviousSession ? palette.accent : palette.warn}
        />
      </Pressable>

      {/* Hero Live Session Revenue Card */}
      <View style={[styles.heroCard, { backgroundColor: palette.heroBg }]}>
        <View style={styles.heroTop}>
          <Text style={[styles.heroEyebrow, { color: palette.heroMuted }]}>
            {activeSession ? "LIVE SESSION REVENUE" : isPreviousSession ? "LAST SESSION REVENUE" : "SESSION REVENUE"}
          </Text>
          <Pressable onPress={() => onNavigate("finances")} hitSlop={8} accessibilityRole="button">
            <Text style={[styles.heroLink, { color: palette.accent }]}>History ›</Text>
          </Pressable>
        </View>
        <Text style={[styles.heroValue, { color: palette.heroText }, TABULAR_NUMS]}>
          {loading && !snapshot ? "Loading…" : formatCurrency(liveRevenue)}
        </Text>
        <View style={styles.heroStats}>
          <View style={styles.heroStatItem}>
            <Text style={[styles.heroStatLabel, { color: palette.heroMuted }]}>Tickets</Text>
            <Text style={[styles.heroStatValue, { color: palette.heroText }, TABULAR_NUMS]}>
              {liveTickets}
            </Text>
          </View>
          <View style={styles.heroDivider} />
          <View style={styles.heroStatItem}>
            <Text style={[styles.heroStatLabel, { color: palette.heroMuted }]}>Avg ticket</Text>
            <Text style={[styles.heroStatValue, { color: palette.heroText }, TABULAR_NUMS]}>
              {formatCurrency(liveAvgTicket)}
            </Text>
          </View>
          <View style={styles.heroDivider} />
          <View style={styles.heroStatItem}>
            <Text style={[styles.heroStatLabel, { color: palette.heroMuted }]}>Ongoing</Text>
            <Text style={[styles.heroStatValue, { color: palette.heroText }, TABULAR_NUMS]}>
              {formatCurrency(ongoingBalance)}
            </Text>
          </View>
        </View>
      </View>

      {/* Compact Action Needed Row */}
      {needsAction ? (
        <View style={styles.actionRow}>
          {pendingBankEvents.length > 0 ? (
            <Pressable
              onPress={() => onNavigate("banks")}
              accessibilityRole="button"
              style={[
                styles.actionCard,
                { backgroundColor: palette.warnSoft, borderColor: palette.border },
              ]}
            >
              <Ionicons name="wallet-outline" size={16} color={palette.warn} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.actionTitle, { color: palette.warn }]} numberOfLines={1}>
                  {pendingBankEvents.length} bank check{pendingBankEvents.length === 1 ? "" : "s"}
                </Text>
                <Text
                  style={[styles.actionSub, { color: palette.text }, TABULAR_NUMS]}
                  numberOfLines={1}
                >
                  {formatCurrency(pendingBankTotal)}
                </Text>
              </View>
            </Pressable>
          ) : null}
          {pendingCancels.length > 0 ? (
            <Pressable
              onPress={() => onNavigate("cancellations")}
              accessibilityRole="button"
              style={[
                styles.actionCard,
                { backgroundColor: palette.dangerSoft, borderColor: palette.border },
              ]}
            >
              <Ionicons name="shield-outline" size={16} color={palette.danger} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.actionTitle, { color: palette.danger }]} numberOfLines={1}>
                  {pendingCancels.length} cancel{pendingCancels.length === 1 ? "" : "s"}
                </Text>
                <Text style={[styles.actionSub, { color: palette.text }]} numberOfLines={1}>
                  Review now
                </Text>
              </View>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Tight 2×2 Live KPI Grid */}
      <View style={styles.gridRow}>
        <Pressable
          onPress={() => onNavigate("orders")}
          style={[styles.kpiCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.kpiLabel, { color: palette.muted }]}>Open orders</Text>
          <Text style={[styles.kpiValue, { color: palette.text }, TABULAR_NUMS]}>
            {liveOpenTickets}
          </Text>
          <Text style={[styles.kpiMeta, { color: palette.muted }]} numberOfLines={1}>
            {liveTickets} in shift
          </Text>
        </Pressable>

        <Pressable
          onPress={() => onNavigate("kds")}
          style={[styles.kpiCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.kpiLabel, { color: palette.muted }]}>Active KDS</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: activeKdsCount > 0 ? palette.accent : palette.text },
              TABULAR_NUMS,
            ]}
          >
            {activeKdsCount}
          </Text>
          <Text style={[styles.kpiMeta, { color: palette.muted }]} numberOfLines={1}>
            In kitchen
          </Text>
        </Pressable>
      </View>

      <View style={styles.gridRow}>
        <Pressable
          onPress={() => onNavigate("banks")}
          style={[styles.kpiCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.kpiLabel, { color: palette.muted }]}>Bank checks</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: pendingBankEvents.length > 0 ? palette.warn : palette.ok },
              TABULAR_NUMS,
            ]}
          >
            {pendingBankEvents.length}
          </Text>
          <Text style={[styles.kpiMeta, { color: palette.muted }]} numberOfLines={1}>
            {pendingBankEvents.length > 0 ? formatCurrency(pendingBankTotal) : "All clear"}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => onNavigate("inventory")}
          style={[styles.kpiCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.kpiLabel, { color: palette.muted }]}>Inventory alerts</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: Number(snapshot?.inventory?.summary?.critical_count || 0) > 0 ? palette.danger : Number(snapshot?.inventory?.summary?.low_stock_count || 0) > 0 ? palette.warn : palette.ok },
              TABULAR_NUMS,
            ]}
          >
            {snapshot?.inventory?.summary?.low_stock_count || 0}
          </Text>
          <Text style={[styles.kpiMeta, { color: palette.muted }]} numberOfLines={1}>
            {snapshot?.inventory?.summary?.critical_count || 0} critical · tap for stock
          </Text>
        </Pressable>
      </View>

      {/* Compact 3×2 Management Grid */}
      <Text style={[styles.sectionTitle, { color: palette.text }]}>Management</Text>
      <View style={styles.mgmtGrid}>
        {quickLinks.map((item) => (
          <Pressable
            key={item.key}
            onPress={() => onNavigate(item.key)}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.mgmtTile,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <View style={[styles.mgmtIconWrap, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name={item.icon} size={19} color={palette.accent} />
              {item.badge && item.badge > 0 ? (
                <View style={[styles.mgmtBadge, { backgroundColor: palette.danger }]}>
                  <Text style={[styles.mgmtBadgeText, TABULAR_NUMS]}>
                    {item.badge > 9 ? "9+" : item.badge}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.mgmtLabel, { color: palette.text }]} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open messages${unreadMessages ? `, ${unreadMessages} unread` : ""}`}
        onPress={() => onNavigate("messages")}
        style={({ pressed }) => [
          styles.messageDock,
          {
            backgroundColor: palette.heroBg,
            borderColor: palette.accent,
            opacity: pressed ? 0.82 : 1,
          },
        ]}
      >
        <Ionicons name="chatbubbles" size={27} color={palette.heroText} />
        <View style={[styles.messageSparkle, { backgroundColor: palette.accent }]}>
          <Ionicons name="sparkles" size={10} color={palette.heroBg} />
        </View>
        {unreadMessages > 0 ? (
          <View style={[styles.messageUnreadBadge, { backgroundColor: palette.danger }]}>
            <Text style={styles.messageUnreadText}>{unreadMessages > 9 ? "9+" : unreadMessages}</Text>
          </View>
        ) : null}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
    gap: 9,
  },
  statusStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
  },
  heroCard: {
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heroEyebrow: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.9,
  },
  heroLink: {
    fontSize: 12,
    fontWeight: "700",
  },
  heroValue: {
    fontSize: 30,
    fontWeight: "700",
    letterSpacing: -0.6,
    marginTop: 2,
    marginBottom: 10,
  },
  heroStats: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.16)",
  },
  heroStatItem: {
    flex: 1,
  },
  heroStatLabel: {
    fontSize: 10,
    fontWeight: "600",
  },
  heroStatValue: {
    fontSize: 13,
    fontWeight: "700",
    marginTop: 1,
  },
  heroDivider: {
    width: StyleSheet.hairlineWidth,
    height: 24,
    backgroundColor: "rgba(255,255,255,0.16)",
    marginHorizontal: 8,
  },
  actionRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  actionCard: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  actionTitle: {
    fontSize: 12,
    fontWeight: "700",
  },
  actionSub: {
    fontSize: 11,
    fontWeight: "600",
    marginTop: 1,
  },
  gridRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  kpiCard: {
    flex: 1,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 74,
    justifyContent: "space-between",
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  kpiValue: {
    fontSize: 22,
    fontWeight: "700",
    marginTop: 2,
  },
  kpiMeta: {
    fontSize: 11,
    marginTop: 1,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "700",
    marginTop: 2,
  },
  mgmtGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  mgmtTile: {
    width: "31.5%",
    flexGrow: 1,
    minHeight: 78,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    gap: 6,
  },
  mgmtIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  mgmtBadge: {
    position: "absolute",
    top: -4,
    right: -6,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  mgmtBadgeText: {
    color: "#FFFFFF",
    fontSize: 9,
    fontWeight: "700",
  },
  messageDock: {
    width: 58,
    height: 58,
    borderRadius: 19,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 3,
    marginBottom: 4,
    position: "relative",
  },
  messageSparkle: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  messageUnreadBadge: {
    position: "absolute",
    top: -7,
    left: -7,
    minWidth: 19,
    height: 19,
    borderRadius: 10,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  messageUnreadText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
  },
  mgmtLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
});
