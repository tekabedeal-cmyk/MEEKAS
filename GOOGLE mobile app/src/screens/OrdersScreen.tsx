import React, { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { ErpOrder } from "../types/erp";
import { calculateOrderTotal, formatCurrency, formatShortDate, formatTime } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { EmptyState, FilterBar, StatusTag } from "../components/ui";

const ORDER_FILTERS = ["all", "queued", "preparing", "ready", "completed"] as const;
type OrderFilter = (typeof ORDER_FILTERS)[number];

interface OrderDaySummary {
  kind: "day";
  dayKey: string;
  orders: ErpOrder[];
  total: number;
}

function toLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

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
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    const start = new Date(end);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    return orders
      .filter((order) => {
        if (filter !== "all" && String(order.status || "").toLowerCase() !== filter) return false;
        const created = new Date(String(order.created_at || ""));
        return !Number.isNaN(created.getTime()) && created >= start && created <= end;
      })
      .sort((a, b) => Date.parse(String(b.created_at || "")) - Date.parse(String(a.created_at || "")));
  }, [filter, orders]);

  const daySummaries = useMemo<OrderDaySummary[]>(() => {
    if (selectedDay) return [];
    const byDay = new Map<string, ErpOrder[]>();
    filtered.forEach((order) => {
      const created = new Date(String(order.created_at || ""));
      const dayKey = toLocalDayKey(created);
      const dayOrders = byDay.get(dayKey) || [];
      dayOrders.push(order);
      byDay.set(dayKey, dayOrders);
    });
    return Array.from(byDay.entries())
      .map(([dayKey, dayOrders]) => ({
        kind: "day" as const,
        dayKey,
        orders: dayOrders,
        total: dayOrders.reduce((sum, order) => sum + calculateOrderTotal(order), 0),
      }))
      .sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  }, [filtered, selectedDay]);

  const visibleOrders = selectedDay
    ? filtered.filter((order) => {
        const created = new Date(String(order.created_at || ""));
        return !Number.isNaN(created.getTime()) && toLocalDayKey(created) === selectedDay;
      })
    : [];
  const listData: (OrderDaySummary | ErpOrder)[] = selectedDay ? visibleOrders : daySummaries;

  return (
    <View style={styles.container}>
      <View style={styles.filterWrap}>
        <FilterBar
          palette={palette}
          options={ORDER_FILTERS}
          value={filter}
          onChange={(nextFilter) => {
            setFilter(nextFilter);
            setSelectedDay(null);
          }}
          formatLabel={(option) => option === "queued" ? "To cook" : option.charAt(0).toUpperCase() + option.slice(1)}
        />
        {selectedDay ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to order days"
            onPress={() => setSelectedDay(null)}
            style={styles.historyHeading}
          >
            <Text style={[styles.historyTitle, { color: palette.text }]}>
              ‹  {formatShortDate(new Date(`${selectedDay}T12:00:00`))}
            </Text>
            <Text style={[styles.historyMeta, { color: palette.muted }]}>Orders · newest first</Text>
          </Pressable>
        ) : (
          <View style={styles.historyHeading}>
            <Text style={[styles.historyTitle, { color: palette.text }]}>Last 7 days</Text>
            <Text style={[styles.historyMeta, { color: palette.muted }]}>Newest day first</Text>
          </View>
        )}
      </View>

      <FlatList
        data={listData}
        keyExtractor={(item) => "kind" in item ? `day-${item.dayKey}` : String(item.id)}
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
            title={selectedDay ? "No orders for this day" : "No recent orders"}
            message={
              selectedDay
                ? "No orders were recorded for this day."
                : filter === "all"
                  ? "No orders were recorded in the last 7 days."
                  : `No ${filter} orders were recorded in the last 7 days.`
            }
          />
        }
        renderItem={({ item }) => {
          if ("kind" in item) {
            const isLatestDay = item.dayKey === daySummaries[0]?.dayKey;
            return (
              <Pressable
                onPress={() => setSelectedDay(item.dayKey)}
                accessibilityRole="button"
                accessibilityLabel={`Open orders for ${formatShortDate(new Date(`${item.dayKey}T12:00:00`))}`}
                style={({ pressed }) => [
                  styles.dayCard,
                  {
                    backgroundColor: isLatestDay ? palette.forest : palette.surface,
                    borderColor: isLatestDay ? palette.forest : palette.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.dayTitle, { color: isLatestDay ? "#FFFFFF" : palette.text }]}>
                    {formatShortDate(new Date(`${item.dayKey}T12:00:00`))}
                  </Text>
                  <Text style={[styles.meta, { color: isLatestDay ? "#D8EBDD" : palette.muted }]}>
                    {item.orders.length} order{item.orders.length === 1 ? "" : "s"}
                  </Text>
                </View>
                <Text style={[styles.total, { color: isLatestDay ? "#FFFFFF" : palette.text }, TABULAR_NUMS]}>
                  {formatCurrency(item.total)}
                </Text>
                <Text style={[styles.dayChevron, { color: isLatestDay ? "#FFFFFF" : palette.accent }]}>›</Text>
              </Pressable>
            );
          }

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
                  label={status.toLowerCase() === "queued" ? "To cook" : status.charAt(0).toUpperCase() + status.slice(1)}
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
    gap: SPACING.sm,
  },
  historyHeading: {
    gap: 2,
    paddingHorizontal: 2,
  },
  historyTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  historyMeta: {
    fontSize: 11,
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
  dayChevron: {
    fontSize: 27,
    lineHeight: 30,
    fontWeight: "500",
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
