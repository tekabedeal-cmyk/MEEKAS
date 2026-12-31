import React, { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { CancellationRequest } from "../types/erp";
import { formatShortDate, formatTime } from "../utils/business";
import { RADIUS, SPACING, type Palette } from "../theme";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { EmptyState, FilterBar, StatusTag } from "../components/ui";

const TABS = ["pending", "history"] as const;
type Tab = (typeof TABS)[number];

export function CancellationsScreen({
  palette,
  pendingRequests,
  refreshing,
  onRefresh,
  onLoadHistory,
  onDecide,
}: {
  palette: Palette;
  pendingRequests: CancellationRequest[];
  refreshing: boolean;
  onRefresh: () => void;
  onLoadHistory: () => Promise<CancellationRequest[]>;
  onDecide: (requestId: string, approve: boolean, note: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>("pending");
  const [history, setHistory] = useState<CancellationRequest[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [decisionTarget, setDecisionTarget] = useState<{
    req: CancellationRequest;
    approve: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (tab !== "history") return;
    let cancelled = false;
    setLoadingHistory(true);
    onLoadHistory()
      .then((rows) => {
        if (!cancelled) setHistory(rows);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onLoadHistory, tab]);

  const items =
    tab === "pending"
      ? pendingRequests.filter((r) => String(r.status || "pending").toLowerCase() === "pending")
      : history;

  const handleConfirm = async (note: string) => {
    if (!decisionTarget) return;
    setBusy(true);
    try {
      await onDecide(decisionTarget.req.id, decisionTarget.approve, note);
      setDecisionTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.filterWrap}>
        <FilterBar
          palette={palette}
          options={TABS}
          value={tab}
          onChange={setTab}
          formatLabel={(opt) =>
            opt === "pending"
              ? `Pending (${pendingRequests.filter((r) => String(r.status || "pending").toLowerCase() === "pending").length})`
              : "7-day history"
          }
        />
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || loadingHistory}
            onRefresh={onRefresh}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        }
        ListEmptyComponent={
          <EmptyState
            palette={palette}
            icon="shield-checkmark-outline"
            title={tab === "pending" ? "No pending cancellations" : "No recent decisions"}
            message={
              tab === "pending"
                ? "Void and item cancellation requests requiring admin approval will appear here."
                : "Approved and rejected cancellation requests from the last 7 days will show here."
            }
          />
        }
        renderItem={({ item }) => {
          const status = String(item.status || "pending").toLowerCase();
          const tone =
            status === "approved" ? "ok" : status === "rejected" ? "danger" : "warn";

          return (
            <View
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}
            >
              <View style={styles.topRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: palette.text }]}>
                    {item.item?.name || "Menu item cancellation"} · {item.item?.qty || 1}×
                  </Text>
                  <Text style={[styles.meta, { color: palette.muted }]}>
                    Ticket #{item.ticket_number || item.order?.session_ticket_number || item.order_id} · Table {item.table_name || item.table_number || item.order?.table_name || item.order?.table_number || "Walk-in"}
                  </Text>
                  <Text style={[styles.meta, { color: palette.muted }]}>
                    {item.requested_by || item.waiter_name || item.order?.waiter_name || "Staff"} · {formatShortDate(item.requested_at || item.created_at)} {formatTime(item.requested_at || item.created_at)}
                  </Text>
                </View>
                <StatusTag
                  palette={palette}
                  label={status.charAt(0).toUpperCase() + status.slice(1)}
                  tone={tone}
                />
              </View>

              {item.reason ? (
                <Text style={[styles.reason, { color: palette.text }]}>
                  Reason: {item.reason}
                </Text>
              ) : null}

              {item.note ? (
                <Text style={[styles.note, { color: palette.muted }]}>Note: {item.note}</Text>
              ) : null}

              {tab === "pending" ? (
                <View style={styles.actionsRow}>
                  <Pressable
                    onPress={() => setDecisionTarget({ req: item, approve: false })}
                    accessibilityRole="button"
                    style={[
                      styles.actionBtn,
                      { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                    ]}
                  >
                    <Ionicons name="close-outline" size={18} color={palette.text} />
                    <Text style={[styles.actionBtnText, { color: palette.text }]}>Reject · Keep item</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setDecisionTarget({ req: item, approve: true })}
                    accessibilityRole="button"
                    style={[
                      styles.actionBtn,
                      { backgroundColor: palette.danger, borderColor: palette.danger },
                    ]}
                  >
                    <Ionicons name="checkmark-outline" size={18} color="#FFFFFF" />
                    <Text style={[styles.actionBtnText, { color: "#FFFFFF" }]}>
                      Approve · Remove item
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        }}
      />

      <ConfirmSheet
        palette={palette}
        centered
        visible={Boolean(decisionTarget)}
        busy={busy}
        title={
          decisionTarget?.approve ? "Approve cancellation?" : "Reject cancellation request?"
        }
        message={
          decisionTarget
            ? `${decisionTarget.req.item?.qty || 1}× ${decisionTarget.req.item?.name || "requested menu item"} · Ticket #${decisionTarget.req.ticket_number || decisionTarget.req.order?.session_ticket_number || decisionTarget.req.order_id} · Table ${decisionTarget.req.table_name || decisionTarget.req.table_number || decisionTarget.req.order?.table_name || "Walk-in"}. ${decisionTarget.req.reason ? `Reason: ${decisionTarget.req.reason}` : "No reason supplied."}`
            : ""
        }
        confirmLabel={decisionTarget?.approve ? "Approve · Remove item" : "Reject · Keep item"}
        confirmTone={decisionTarget?.approve ? "danger" : "accent"}
        notePlaceholder="Add an audit note for the shift log…"
        onCancel={() => setDecisionTarget(null)}
        onConfirm={handleConfirm}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  filterWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
  },
  list: {
    padding: SPACING.lg,
    paddingTop: SPACING.sm,
    gap: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  reason: {
    fontSize: 14,
    lineHeight: 20,
  },
  note: {
    fontSize: 12,
    fontStyle: "italic",
  },
  actionsRow: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginTop: 4,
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
    fontSize: 14,
    fontWeight: "700",
  },
});
