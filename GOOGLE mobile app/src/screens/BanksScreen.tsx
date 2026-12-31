import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { BankTransaction, GroupedBankEvent } from "../types/erp";
import {
  BANK_FILTER_METHODS,
  formatCurrency,
  formatShortDate,
  formatTime,
  groupBankEvents,
} from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { EmptyState, MetricTile, StatusTag } from "../components/ui";

const BANK_LOGOS: Record<string, ImageSourcePropType> = {
  CBE: require("../../assets/cbe.png"),
  Telebirr: require("../../assets/telebirr.png"),
  "Abyssinia Bank": require("../../assets/abby.png"),
  Yagout: require("../../assets/yagout.png"),
};

const BANK_FILTER_ICONS: Record<string, ImageSourcePropType | null> = {
  CBE: BANK_LOGOS.CBE,
  Telebirr: BANK_LOGOS.Telebirr,
  "Abyssinia Bank": BANK_LOGOS["Abyssinia Bank"],
  Yagout: BANK_LOGOS.Yagout,
  "Other Bank": null,
  Card: null,
};

type BankMethodFilter = (typeof BANK_FILTER_METHODS)[number];

function toLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

interface PaymentDaySummary {
  kind: "day";
  dayKey: string;
  events: GroupedBankEvent[];
  total: number;
}

export function BanksScreen({
  palette,
  transactions,
  activeSessionId,
  latestSessionId,
  cashCollected,
  bottomInset = 0,
  refreshing,
  onRefresh,
  onReconcile,
}: {
  palette: Palette;
  transactions: BankTransaction[];
  activeSessionId?: string;
  latestSessionId?: string;
  cashCollected: number;
  bottomInset?: number;
  refreshing: boolean;
  onRefresh: () => void;
  onReconcile: (
    event: GroupedBankEvent,
    action: "verify" | "not-received",
    note: string
  ) => Promise<void>;
}) {
  const [method, setMethod] = useState<BankMethodFilter | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    event: GroupedBankEvent;
    action: "verify" | "not-received";
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const grouped = useMemo(() => groupBankEvents(transactions), [transactions]);
  const totalsSessionId = activeSessionId || latestSessionId || "";
  const [totalsSegmentWidth, setTotalsSegmentWidth] = useState(0);
  const totalsMarquee = useRef(new Animated.Value(0)).current;

  const sessionTransferTotals = useMemo(() => {
    if (!totalsSessionId) return [];
    const sessionTransactions = transactions.filter(
      (transaction) => String(transaction.session_id || "") === String(totalsSessionId)
    );
    return groupBankEvents(sessionTransactions)
      .filter((event) => event.method.toLowerCase() !== "cash" && event.received_amount > 0)
      .reduce<{ method: string; amount: number }[]>((totals, event) => {
        const existing = totals.find((entry) => entry.method === event.method);
        if (existing) existing.amount += event.received_amount;
        else totals.push({ method: event.method, amount: event.received_amount });
        return totals;
      }, [])
      .sort((a, b) => b.amount - a.amount);
  }, [latestSessionId, activeSessionId, totalsSessionId, transactions]);

  useEffect(() => {
    totalsMarquee.stopAnimation();
    if (!totalsSegmentWidth || !sessionTransferTotals.length) {
      totalsMarquee.setValue(0);
      return;
    }
    const animation = Animated.loop(
      Animated.timing(totalsMarquee, {
        toValue: -totalsSegmentWidth,
        duration: Math.max(8500, totalsSegmentWidth * 20),
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => animation.stop();
  }, [sessionTransferTotals.length, totalsMarquee, totalsSegmentWidth, totalsSessionId]);

  const transferEvents = useMemo(
    () => grouped.filter((event) => event.method.toLowerCase() !== "cash"),
    [grouped]
  );
  const activeSessionTransferEvents = useMemo(() => {
    if (!activeSessionId) return [];
    const sessionTransactions = transactions.filter(
      (transaction) => String(transaction.session_id || "") === String(activeSessionId)
    );
    return groupBankEvents(sessionTransactions).filter(
      (event) => event.method.toLowerCase() !== "cash"
    );
  }, [activeSessionId, transactions]);
  const pendingTotal = useMemo(
    () =>
      activeSessionTransferEvents
        .filter((e) => e.reconciliation_status === "pending")
        .reduce((sum, e) => sum + e.received_amount, 0),
    [activeSessionTransferEvents]
  );

  const visibleEvents = useMemo(() => {
    const filtered = method
      ? transferEvents.filter((event) => event.method.toLowerCase() === method.toLowerCase())
      : transferEvents;
    if (!selectedDay) return filtered;
    return filtered.filter((event) => {
      const created = new Date(String(event.created_at || ""));
      return !Number.isNaN(created.getTime()) && toLocalDayKey(created) === selectedDay;
    });
  }, [transferEvents, method, selectedDay]);

  const paymentDays = useMemo<PaymentDaySummary[]>(() => {
    if (!method) return [];
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    const start = new Date(end);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);

    const byDay = new Map<string, GroupedBankEvent[]>();
    transferEvents
      .filter((event) => event.method.toLowerCase() === method.toLowerCase())
      .forEach((event) => {
        const created = new Date(String(event.created_at || ""));
        if (Number.isNaN(created.getTime()) || created < start || created > end) return;
        const dayKey = toLocalDayKey(created);
        const events = byDay.get(dayKey) || [];
        events.push(event);
        byDay.set(dayKey, events);
      });

    return Array.from(byDay.entries())
      .map(([dayKey, events]) => ({
        kind: "day" as const,
        dayKey,
        events: events.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
        total: events.reduce((sum, event) => sum + event.received_amount, 0),
      }))
      .sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  }, [transferEvents, method]);

  const listData: (GroupedBankEvent | PaymentDaySummary)[] = !method
    ? []
    : selectedDay
      ? visibleEvents
      : paymentDays;

  const handleMethodSelect = (bankMethod: BankMethodFilter) => {
    setMethod((current) => current === bankMethod ? null : bankMethod);
    setSelectedDay(null);
  };

  const handleConfirm = async (note: string) => {
    if (!pendingAction) return;
    setBusy(true);
    try {
      await onReconcile(pendingAction.event, pendingAction.action, note);
      setPendingAction(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <FlatList
        data={listData}
        keyExtractor={(item) => "kind" in item ? `day-${item.dayKey}` : item.payment_event_id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        }
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={styles.summaryRow}>
              <MetricTile
                palette={palette}
                label="Pending transfers"
                value={formatCurrency(pendingTotal)}
                meta="Awaiting bank check"
                tone={pendingTotal > 0 ? "warn" : "ok"}
              />
              <MetricTile
                palette={palette}
                label="Cash collected"
                value={formatCurrency(activeSessionId ? cashCollected : 0)}
                meta={activeSessionId ? "Cash payments · active POS session" : "No active POS session"}
              />
            </View>
            <View
              style={[
                styles.totalsCard,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}
              accessibilityLabel={`${activeSessionId ? "Active" : "Latest"} session transfer totals${sessionTransferTotals.length ? `: ${sessionTransferTotals.map(({ method: bankMethod, amount }) => `${bankMethod} ${formatCurrency(amount)}`).join(", ")}` : ". No transfer payments recorded."}`}
            >
              <View style={styles.totalsHeader}>
                <Text style={[styles.totalsTitle, { color: palette.text }]}>Session transfer totals</Text>
                <Text style={[styles.totalsMeta, { color: palette.muted }]}>
                  {activeSessionId ? "Active session" : latestSessionId ? "Latest session" : "No POS session"}
                </Text>
              </View>
              {sessionTransferTotals.length ? (
                <View style={styles.totalsViewport}>
                  <Animated.View
                    style={[styles.totalsTrack, { transform: [{ translateX: totalsMarquee }] }]}
                  >
                    {[0, 1].map((copy) => (
                      <View
                        key={`session-transfer-totals-${copy}`}
                        style={styles.totalsSegment}
                        onLayout={copy === 0 ? (event) => setTotalsSegmentWidth(event.nativeEvent.layout.width) : undefined}
                        accessibilityElementsHidden={copy === 1}
                        importantForAccessibility={copy === 1 ? "no-hide-descendants" : "auto"}
                      >
                        {sessionTransferTotals.map(({ method: bankMethod, amount }) => {
                          const logo = BANK_FILTER_ICONS[bankMethod as BankMethodFilter];
                          return (
                            <View key={`${copy}-${bankMethod}`} style={styles.totalsItem}>
                              {logo ? (
                                <Image source={logo} style={styles.totalsLogo} resizeMode="contain" />
                              ) : (
                                <Ionicons
                                  name={bankMethod === "Card" ? "card-outline" : "business-outline"}
                                  size={19}
                                  color={palette.accent}
                                />
                              )}
                              <Text style={[styles.totalsItemText, { color: palette.text }]} numberOfLines={1}>
                                {bankMethod} · {formatCurrency(amount)}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    ))}
                  </Animated.View>
                </View>
              ) : (
                <Text style={[styles.totalsEmpty, { color: palette.muted }]}>
                  Transfer totals appear here when payments are recorded.
                </Text>
              )}
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.methodFilters}
              accessibilityLabel="Filter by transfer method"
            >
              {BANK_FILTER_METHODS.map((bankMethod) => {
                const selected = method === bankMethod;
                const logo = BANK_FILTER_ICONS[bankMethod];
                return (
                  <Pressable
                    key={bankMethod}
                    accessibilityRole="button"
                    accessibilityLabel={`Show ${bankMethod} transfers`}
                    accessibilityState={{ selected }}
                    onPress={() => handleMethodSelect(bankMethod)}
                    style={[
                      styles.methodFilter,
                      {
                        backgroundColor: selected ? palette.accentSoft : palette.surface,
                        borderColor: selected ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    {logo ? (
                      <Image source={logo} style={styles.methodFilterLogo} resizeMode="contain" />
                    ) : (
                      <Ionicons
                        name={bankMethod === "Card" ? "card-outline" : "business-outline"}
                        size={25}
                        color={selected ? palette.accent : palette.muted}
                      />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
            {method ? (
              <View style={styles.historyHeading}>
                {selectedDay ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Back to payment days"
                    onPress={() => setSelectedDay(null)}
                    style={styles.historyBack}
                  >
                    <Ionicons name="arrow-back" size={19} color={palette.accent} />
                    <Text style={[styles.historyTitle, { color: palette.text }]}>
                      {formatShortDate(new Date(`${selectedDay}T12:00:00`))}
                    </Text>
                  </Pressable>
                ) : (
                  <Text style={[styles.historyTitle, { color: palette.text }]}>
                    {method} · Last 7 days
                  </Text>
                )}
                <Text style={[styles.historyMeta, { color: palette.muted }]}>
                  {selectedDay ? "Payment details" : "Newest day first"}
                </Text>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          !method ? (
            <Text style={[styles.selectMethodPrompt, { color: palette.muted }]}>Select Method</Text>
          ) : (
            <EmptyState
              palette={palette}
              icon="wallet-outline"
              title={selectedDay ? "No transfers found" : "No recent payments"}
              message={
                selectedDay
                  ? "No payment events recorded for this day."
                  : "No payments recorded in the last 7 days."
              }
            />
          )
        }
        renderItem={({ item }) => {
          if ("kind" in item) {
            const isLatestDay = item.dayKey === paymentDays[0]?.dayKey;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${method} payments for ${formatShortDate(new Date(`${item.dayKey}T12:00:00`))}`}
                onPress={() => setSelectedDay(item.dayKey)}
                style={[
                  styles.dayCard,
                  {
                    backgroundColor: isLatestDay ? palette.forest : palette.surface,
                    borderColor: isLatestDay ? palette.forest : palette.border,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.dayTitle, { color: isLatestDay ? "#FFFFFF" : palette.text }]}>
                    {formatShortDate(new Date(`${item.dayKey}T12:00:00`))}
                  </Text>
                  <Text style={[styles.meta, { color: isLatestDay ? "#D8EBDD" : palette.muted }]}>
                    {item.events.length} payment{item.events.length === 1 ? "" : "s"}
                  </Text>
                </View>
                <Text style={[styles.amount, { color: isLatestDay ? "#FFFFFF" : palette.text }, TABULAR_NUMS]}>
                  {formatCurrency(item.total)}
                </Text>
                <Ionicons name="chevron-forward" size={20} color={isLatestDay ? "#FFFFFF" : palette.accent} />
              </Pressable>
            );
          }

          const isCash = item.method.toLowerCase() === "cash";
          const logo = BANK_LOGOS[item.method];
          const tone =
            item.reconciliation_status === "received"
              ? "ok"
              : item.reconciliation_status === "not_received"
                ? "danger"
                : "warn";
          const label =
            item.reconciliation_status === "received"
              ? "Verified"
              : item.reconciliation_status === "not_received"
                ? "Not received"
                : "Pending";

          return (
            <View
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}
            >
              <View style={styles.topRow}>
                <View style={[styles.logoBox, { backgroundColor: palette.surfaceAlt }]}>
                  {logo ? (
                    <Image source={logo} style={styles.logo} resizeMode="contain" />
                  ) : (
                    <Ionicons
                      name={isCash ? "cash-outline" : "business-outline"}
                      size={20}
                      color={palette.accent}
                    />
                  )}
                </View>

                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.method, { color: palette.text }]} numberOfLines={1}>
                    {item.method}
                  </Text>
                  <Text style={[styles.meta, { color: palette.muted }]} numberOfLines={1}>
                    {item.table_label} · {item.waiter_name} · {formatTime(item.created_at)}
                  </Text>
                  {item.ticket_numbers.length > 0 ? (
                    <Text style={[styles.tickets, { color: palette.muted }]} numberOfLines={1}>
                      Tickets: {item.ticket_numbers.join(", ")}
                    </Text>
                  ) : null}
                  <Text style={[styles.tickets, { color: palette.muted }]} numberOfLines={1}>
                    Sale {formatCurrency(item.amount)} · Tip {formatCurrency(item.tip_amount)}
                  </Text>
                </View>

                <View style={styles.amountCol}>
                  <Text style={[styles.meta, { color: palette.muted }]}>Received</Text>
                  <Text style={[styles.amount, { color: palette.text }, TABULAR_NUMS]}>
                    {formatCurrency(item.received_amount)}
                  </Text>
                  {!isCash ? (
                    <StatusTag palette={palette} label={label} tone={tone} />
                  ) : (
                    <StatusTag palette={palette} label="Cash" tone="neutral" />
                  )}
                </View>
              </View>

              {!isCash && item.reconciliation_status !== "received" ? (
                <View style={styles.actionsRow}>
                  <Pressable
                    onPress={() => setPendingAction({ event: item, action: "not-received" })}
                    accessibilityRole="button"
                    style={[
                      styles.actionBtn,
                      { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                    ]}
                  >
                    <Ionicons name="close-circle-outline" size={16} color={palette.danger} />
                    <Text style={[styles.actionBtnText, { color: palette.danger }]}>
                      Not received
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setPendingAction({ event: item, action: "verify" })}
                    accessibilityRole="button"
                    style={[
                      styles.actionBtn,
                      { backgroundColor: palette.ok, borderColor: palette.ok },
                    ]}
                  >
                    <Ionicons name="checkmark-circle-outline" size={16} color="#FFFFFF" />
                    <Text style={[styles.actionBtnText, { color: "#FFFFFF" }]}>Verify</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        }}
      />

      <ConfirmSheet
        palette={palette}
        bottomOffset={Math.max(bottomInset, 8) + 64}
        visible={Boolean(pendingAction)}
        busy={busy}
        title={
          pendingAction?.action === "verify"
            ? "Verify bank transfer?"
            : "Mark transfer not received?"
        }
        message={
          pendingAction
            ? `${pendingAction.event.method} · Received ${formatCurrency(pendingAction.event.received_amount)} · Sale ${formatCurrency(pendingAction.event.amount)} (${pendingAction.event.payment_ids.length} linked ticket row${pendingAction.event.payment_ids.length === 1 ? "" : "s"}).`
            : ""
        }
        confirmLabel={
          pendingAction?.action === "verify" ? "Verify transfer" : "Mark not received"
        }
        confirmTone={pendingAction?.action === "verify" ? "ok" : "danger"}
        requireNote={pendingAction?.action === "not-received"}
        notePlaceholder={
          pendingAction?.action === "verify"
            ? "Optional receipt or reference note…"
            : "Explain why the transfer was not matched…"
        }
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirm}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBlock: {
    gap: SPACING.md,
    marginBottom: SPACING.xs,
  },
  summaryRow: {
    flexDirection: "row",
    gap: SPACING.md,
  },
  totalsCard: {
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    overflow: "hidden",
    gap: SPACING.xs,
  },
  totalsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  totalsTitle: {
    fontSize: 12,
    fontWeight: "700",
  },
  totalsMeta: {
    fontSize: 10,
    fontWeight: "600",
  },
  totalsViewport: {
    overflow: "hidden",
    minHeight: 26,
    justifyContent: "center",
  },
  totalsTrack: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
  },
  totalsSegment: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.lg,
    paddingRight: SPACING.lg,
  },
  totalsItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs,
  },
  totalsLogo: {
    width: 20,
    height: 20,
  },
  totalsItemText: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  totalsEmpty: {
    fontSize: 11,
    paddingVertical: 5,
  },
  methodFilters: {
    gap: SPACING.sm,
    paddingVertical: 2,
  },
  methodFilter: {
    width: 54,
    height: 54,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  methodFilterLogo: {
    width: 38,
    height: 38,
  },
  historyHeading: {
    gap: 3,
    paddingTop: SPACING.xs,
  },
  historyBack: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs,
  },
  historyTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  historyMeta: {
    fontSize: 11,
  },
  selectMethodPrompt: {
    textAlign: "center",
    paddingVertical: SPACING.xl,
    fontSize: 14,
    fontWeight: "600",
  },
  dayCard: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  dayTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  list: {
    padding: SPACING.lg,
    gap: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  logoBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  logo: {
    width: 34,
    height: 34,
  },
  method: {
    fontSize: 15,
    fontWeight: "700",
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  tickets: {
    fontSize: 11,
    marginTop: 2,
  },
  amountCol: {
    alignItems: "flex-end",
    gap: 5,
  },
  amount: {
    fontSize: 15,
    fontWeight: "700",
  },
  actionsRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
});
