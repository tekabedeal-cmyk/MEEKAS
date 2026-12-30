import React, { useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as ScreenOrientation from "expo-screen-orientation";
import { Ionicons } from "@expo/vector-icons";
import type { ErpOrder } from "../types/erp";
import { formatElapsed } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { EmptyState, FilterBar, StatusTag } from "../components/ui";

const KDS_FILTERS = ["all", "queued", "preparing", "ready", "completed"] as const;
type KdsFilter = (typeof KDS_FILTERS)[number];

/** Isolated 1-second timer so elapsed ticks never re-render the parent screen or root app. */
function ElapsedTimer({
  createdAt,
  palette,
}: {
  createdAt?: string;
  palette: Palette;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const label = formatElapsed(createdAt, now);
  const mins = createdAt
    ? Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60000))
    : 0;
  const color = mins >= 15 ? palette.danger : mins >= 8 ? palette.warn : palette.muted;

  return (
    <Text style={[styles.timer, { color }, TABULAR_NUMS]}>{label}</Text>
  );
}

function nextStatusFor(status: string): { target: string; label: string } | null {
  const s = status.toLowerCase();
  if (s === "queued") return { target: "preparing", label: "Start preparing" };
  if (s === "preparing") return { target: "ready", label: "Mark ready" };
  if (s === "ready") return { target: "completed", label: "Complete" };
  return null;
}

export function KdsScreen({
  palette,
  orders,
  wsConnected,
  refreshing,
  onRefresh,
  onAdvanceStatus,
}: {
  palette: Palette;
  orders: ErpOrder[];
  wsConnected: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onAdvanceStatus: (orderId: number | string, status: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<KdsFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== "android" && Platform.OS !== "ios") return;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, []);

  const visibleOrders = useMemo(() => {
    if (filter === "all") return orders;
    return orders.filter((o) => String(o.status || "").toLowerCase() === filter);
  }, [filter, orders]);

  const handleAdvance = async (orderId: number | string, target: string) => {
    setBusyId(String(orderId));
    try {
      await onAdvanceStatus(orderId, target);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <View style={styles.liveRow}>
          <Ionicons
            name={wsConnected ? "radio-button-on" : "cloud-offline-outline"}
            size={14}
            color={wsConnected ? palette.ok : palette.warn}
          />
          <Text style={[styles.liveText, { color: wsConnected ? palette.ok : palette.warn }]}>
            {wsConnected ? "Live kitchen feed" : "Reconnecting (30s fallback)"}
          </Text>
        </View>
        <FilterBar
          palette={palette}
          options={KDS_FILTERS}
          value={filter}
          onChange={setFilter}
        />
      </View>

      <FlatList
        data={visibleOrders}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        }
        ListEmptyComponent={
          <EmptyState
            palette={palette}
            icon="tv-outline"
            title="Kitchen queue is clear"
            message={
              filter === "all"
                ? "New kitchen tickets will stream here automatically."
                : `No tickets currently marked as ${filter}.`
            }
          />
        }
        renderItem={({ item }) => {
          const status = String(item.status || "queued").toLowerCase();
          const next = nextStatusFor(status);
          const ticket = item.order_ref || `#${item.id}`;
          const tone =
            status === "ready"
              ? "accent"
              : status === "completed"
                ? "ok"
                : status === "preparing"
                  ? "warn"
                  : "neutral";

          return (
            <View
              style={[
                styles.ticketCard,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}
            >
              <View style={styles.ticketHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.ticketTitle, { color: palette.text }]}>
                    {ticket} · {item.table_name || item.table_number || "Walk-in"}
                  </Text>
                  <Text style={[styles.ticketMeta, { color: palette.muted }]}>
                    {item.kitchen_station || "Main kitchen"} · {item.waiter_name || "Unassigned"}
                  </Text>
                </View>
                <View style={styles.headerRight}>
                  {status !== "completed" ? (
                    <ElapsedTimer createdAt={item.created_at} palette={palette} />
                  ) : null}
                  <StatusTag
                    palette={palette}
                    label={status.charAt(0).toUpperCase() + status.slice(1)}
                    tone={tone}
                  />
                </View>
              </View>

              <View style={styles.itemsList}>
                {(item.items || [])
                  .filter((line) => !line.is_cancelled)
                  .map((line, idx) => (
                    <Text
                      key={line.line_id || `${line.name}-${idx}`}
                      style={[styles.lineItem, { color: palette.text }]}
                    >
                      <Text style={{ fontWeight: "700" }}>{line.qty}×</Text> {line.name}
                    </Text>
                  ))}
              </View>

              {item.notes ? (
                <Text style={[styles.note, { color: palette.warn, backgroundColor: palette.warnSoft }]}>
                  Note: {item.notes}
                </Text>
              ) : null}

              {next ? (
                <Pressable
                  disabled={busyId === String(item.id)}
                  onPress={() => handleAdvance(item.id, next.target)}
                  accessibilityRole="button"
                  style={[
                    styles.advanceBtn,
                    {
                      backgroundColor: status === "preparing" ? palette.ok : palette.accent,
                      opacity: busyId === String(item.id) ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.advanceText,
                      { color: status === "preparing" ? "#FFFFFF" : palette.accentText },
                    ]}
                  >
                    {busyId === String(item.id) ? "Updating…" : next.label}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    gap: 6,
  },
  liveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  liveText: {
    fontSize: 12,
    fontWeight: "600",
  },
  list: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: SPACING.xxl,
  },
  ticketCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  ticketHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  ticketTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  ticketMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  headerRight: {
    alignItems: "flex-end",
    gap: 4,
  },
  timer: {
    fontSize: 14,
    fontWeight: "700",
  },
  itemsList: {
    gap: 4,
    paddingVertical: 4,
  },
  lineItem: {
    fontSize: 15,
  },
  note: {
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
  },
  advanceBtn: {
    minHeight: 46,
    borderRadius: RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  advanceText: {
    fontSize: 15,
    fontWeight: "700",
  },
});
