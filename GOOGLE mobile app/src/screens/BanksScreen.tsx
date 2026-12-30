import React, { useMemo, useState } from "react";
import {
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { BankTransaction, GroupedBankEvent } from "../types/erp";
import {
  BANK_FILTER_METHODS,
  canonicalPaymentMethod,
  formatCurrency,
  formatTime,
  groupBankEvents,
} from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { EmptyState, FilterBar, MetricTile, StatusTag } from "../components/ui";

const BANK_LOGOS: Record<string, ImageSourcePropType> = {
  CBE: require("../../assets/cbe.png"),
  Telebirr: require("../../assets/telebirr.png"),
  "Abyssinia Bank": require("../../assets/abby.png"),
  Yagout: require("../../assets/yagout.png"),
};

type BankMethodFilter = (typeof BANK_FILTER_METHODS)[number];

export function BanksScreen({
  palette,
  transactions,
  refreshing,
  onRefresh,
  onReconcile,
}: {
  palette: Palette;
  transactions: BankTransaction[];
  refreshing: boolean;
  onRefresh: () => void;
  onReconcile: (
    event: GroupedBankEvent,
    action: "verify" | "not-received",
    note: string
  ) => Promise<void>;
}) {
  const [method, setMethod] = useState<BankMethodFilter>("all");
  const [pendingAction, setPendingAction] = useState<{
    event: GroupedBankEvent;
    action: "verify" | "not-received";
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const grouped = useMemo(() => groupBankEvents(transactions), [transactions]);

  const cashTotal = useMemo(
    () =>
      transactions
        .filter((tx) => canonicalPaymentMethod(tx.method).toLowerCase() === "cash")
        .reduce((sum, tx) => sum + Number(tx.amount || 0), 0),
    [transactions]
  );

  const pendingTotal = useMemo(
    () =>
      grouped
        .filter(
          (e) =>
            e.method.toLowerCase() !== "cash" &&
            e.verification_status === "pending"
        )
        .reduce((sum, e) => sum + e.amount, 0),
    [grouped]
  );

  const visibleEvents = useMemo(() => {
    if (method === "all") return grouped;
    return grouped.filter(
      (e) => e.method.toLowerCase() === method.toLowerCase()
    );
  }, [grouped, method]);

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
        data={visibleEvents}
        keyExtractor={(item) => item.payment_event_id}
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
                value={formatCurrency(cashTotal)}
                meta="Recorded in drawer"
              />
            </View>
            <FilterBar
              palette={palette}
              options={BANK_FILTER_METHODS}
              value={method}
              onChange={setMethod}
            />
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            palette={palette}
            icon="wallet-outline"
            title="No transfers found"
            message={
              method === "all"
                ? "Payment events will appear here grouped by real bank transfer."
                : `No ${method} payments recorded yet.`
            }
          />
        }
        renderItem={({ item }) => {
          const isCash = item.method.toLowerCase() === "cash";
          const logo = BANK_LOGOS[item.method];
          const tone =
            item.verification_status === "verified"
              ? "ok"
              : item.verification_status === "not_received"
                ? "danger"
                : "warn";
          const label =
            item.verification_status === "verified"
              ? "Verified"
              : item.verification_status === "not_received"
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
                </View>

                <View style={styles.amountCol}>
                  <Text style={[styles.amount, { color: palette.text }, TABULAR_NUMS]}>
                    {formatCurrency(item.amount)}
                  </Text>
                  {!isCash ? (
                    <StatusTag palette={palette} label={label} tone={tone} />
                  ) : (
                    <StatusTag palette={palette} label="Cash" tone="neutral" />
                  )}
                </View>
              </View>

              {!isCash && item.verification_status !== "verified" ? (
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
        visible={Boolean(pendingAction)}
        busy={busy}
        title={
          pendingAction?.action === "verify"
            ? "Verify bank transfer?"
            : "Mark transfer not received?"
        }
        message={
          pendingAction
            ? `${pendingAction.event.method} · ${formatCurrency(pendingAction.event.amount)} (${pendingAction.event.payment_ids.length} linked ticket row${pendingAction.event.payment_ids.length === 1 ? "" : "s"}).`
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
