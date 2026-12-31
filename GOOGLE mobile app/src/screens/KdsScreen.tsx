import React, { useEffect, useMemo, useState } from "react";
import {
  FlatList,
  useWindowDimensions,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ErpOrder } from "../types/erp";
import { formatElapsed } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { EmptyState, FilterBar, StatusTag } from "../components/ui";

const KDS_FILTERS = ["queued", "ready", "completed"] as const;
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


function getKitchenItems(order: ErpOrder) {
  return (order.items || [])
    .map((line, index) => ({ line, index }))
    .filter(({ line }) =>
      !line.is_cancelled && String(line.display_category || "kitchen").trim().toLowerCase() === "kitchen"
    );
}

function getKitchenStage(items: ReturnType<typeof getKitchenItems>): "queued" | "ready" | "completed" | null {
  const statuses = items.map(({ line }) => String(line.status || "queued").trim().toLowerCase());
  if (statuses.length === 0) return null;
  if (statuses.every((status) => status === "completed")) return "completed";
  if (statuses.every((status) => status === "ready" || status === "completed")) return "ready";
  return "queued";
}

function nextStatusFor(status: "queued" | "ready" | "completed" | null): { target: string; label: string } | null {
  if (status === "queued") return { target: "ready", label: "Ready" };
  if (status === "ready") return { target: "completed", label: "Completed" };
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
  onAdvanceStatus: (order: ErpOrder, status: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<KdsFilter>("queued");
  const [busyId, setBusyId] = useState<string | null>(null);

  const { width } = useWindowDimensions();
  const wideLayout = width >= 700;

  const visibleOrders = useMemo(() => {
    const matchingById = new Map<string, ErpOrder>();
    for (const order of orders) {
      if (getKitchenStage(getKitchenItems(order)) === filter) {
        // The ERP board renders one card per order ID; mirror that if an API
        // refresh contains duplicate rows for the same ticket.
        matchingById.set(String(order.id), order);
      }
    }
    return Array.from(matchingById.values()).sort((a, b) => {
        const aTime = Date.parse(String(a.created_at || "")) || 0;
        const bTime = Date.parse(String(b.created_at || "")) || 0;
        return bTime - aTime;
      });
  }, [filter, orders]);

  const handleAdvance = async (order: ErpOrder, target: string) => {
    setBusyId(String(order.id));
    try {
      await onAdvanceStatus(order, target);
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
          formatLabel={(option) => option === "queued" ? "To cook" : option.charAt(0).toUpperCase() + option.slice(1)}
        />
      </View>

      <FlatList
        data={visibleOrders}
        keyExtractor={(item) => String(item.id)}
        numColumns={wideLayout ? 2 : 1}
        key={wideLayout ? "wide" : "narrow"}
        columnWrapperStyle={wideLayout ? styles.ticketRow : undefined}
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
              `No tickets currently marked as ${filter === "queued" ? "To cook" : filter}.`
            }
          />
        }
        renderItem={({ item }) => {
          const kitchenItems = getKitchenItems(item);
          const status = getKitchenStage(kitchenItems);
          if (!status) return null;
          const next = nextStatusFor(status);
          const ticket = item.order_ref || `#${item.id}`;
          const tone =
            status === "ready"
              ? "accent"
              : status === "completed"
                ? "ok"
                : "neutral";

          return (
            <View
              style={[
                styles.ticketCard,
                wideLayout && styles.ticketCardWide,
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
                    label={status === "queued" ? "To cook" : status.charAt(0).toUpperCase() + status.slice(1)}
                    tone={tone}
                  />
                </View>
              </View>

              <View style={styles.itemsList}>
                {kitchenItems.map(({ line, index }) => (
                    <Text
                      key={line.line_id || `${line.name}-${index}`}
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
                  onPress={() => handleAdvance(item, next.target)}
                  accessibilityRole="button"
                  style={[
                    styles.advanceBtn,
                    {
                      backgroundColor: status === "ready" ? palette.ok : palette.accent,
                      opacity: busyId === String(item.id) ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.advanceText,
                      { color: status === "ready" ? "#FFFFFF" : palette.accentText },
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
  ticketRow: {
    gap: SPACING.md,
  },
  ticketCardWide: {
    flex: 1,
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
