import React, { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { ErpOrder } from "../types/erp";
import { calculateOrderTotal, formatCurrency, formatTime } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { EmptyState, FilterBar, StatusTag } from "../components/ui";

const ORDER_FILTERS = ["all", "queued", "preparing", "ready", "completed"] as const;
type OrderFilter = (typeof ORDER_FILTERS)[number];

function toneForStatus(status: string): "ok" | "warn" | "accent" | "danger" | "neutral" {
  const s = status.toLowerCase();
  if (s === "completed" || s === "paid" || s === "served") return "ok";
  if (s === "ready") return "accent";
  if (s === "preparing" || s === "queued") return "warn";
  if (s === "cancelled" || s === "voided") return "danger";
  return "neutral";
}

export function OrdersScreen({
  palette,
  orders,
  refreshing,
  onRefresh,
  onSelectOrder,
}: {
  palette: Palette;
  orders: ErpOrder[];
  refreshing: boolean;
  onRefresh: () => void;
  onSelectOrder: (order: ErpOrder) => void;
}) {
  const [filter, setFilter] = useState<OrderFilter>("all");

  const filtered = useMemo(() => {
    const base = [...orders].sort((a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
    );
    if (filter === "all") return base;
    return base.filter((o) => String(o.status || "").toLowerCase() === filter);
  }, [filter, orders]);

  return (
    <View style={styles.container}>
      <View style={styles.filterWrap}>
        <FilterBar
          palette={palette}
          options={ORDER_FILTERS}
          value={filter}
          onChange={setFilter}
        />
      </View>

      <FlatList
        data={filtered}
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
            icon="receipt-outline"
            title="No orders here"
            message={
              filter === "all"
                ? "Orders from the register will appear here as soon as they are placed."
                : `No orders currently marked as ${filter}.`
            }
          />
        }
        renderItem={({ item }) => {
          const total = calculateOrderTotal(item);
          const ticket = item.order_ref || `#${item.id}`;
          const table = item.table_name || item.table_number || "Walk-in";
          const itemCount = (item.items || []).reduce(
            (sum, line) => sum + (line.is_cancelled ? 0 : Number(line.qty || 0)),
            0
          );
          const status = String(item.status || "queued");

          return (
            <Pressable
              onPress={() => onSelectOrder(item)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <View style={styles.topRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.ticket, { color: palette.text }]}>{ticket}</Text>
                  <Text style={[styles.meta, { color: palette.muted }]} numberOfLines={1}>
                    {table} · {item.waiter_name || "Unassigned"} · {formatTime(item.created_at)}
                  </Text>
                </View>
                <Text style={[styles.total, { color: palette.text }, TABULAR_NUMS]}>
                  {formatCurrency(total)}
                </Text>
              </View>

              <View style={styles.bottomRow}>
                <Text style={[styles.meta, { color: palette.muted }, TABULAR_NUMS]}>
                  {itemCount} item{itemCount === 1 ? "" : "s"}
                </Text>
                <StatusTag
                  palette={palette}
                  label={status.charAt(0).toUpperCase() + status.slice(1)}
                  tone={toneForStatus(status)}
                />
              </View>
            </Pressable>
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
    gap: SPACING.md,
  },
  ticket: {
    fontSize: 16,
    fontWeight: "700",
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  total: {
    fontSize: 16,
    fontWeight: "700",
  },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
});
