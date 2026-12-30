import React, { useEffect, useState } from "react";
import {
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import type { ErpOrder, PosReport } from "../types/erp";
import {
  calculateOrderTotal,
  formatCurrency,
  formatShortDate,
  toDateKey,
} from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import {
  AppCard,
  EmptyState,
  ListRow,
  MetricTile,
  SectionHeader,
  SkeletonBlock,
} from "../components/ui";

export function SalesDetailsScreen({
  palette,
  onLoadRange,
  onSelectOrder,
}: {
  palette: Palette;
  onLoadRange: (fromDate: string, toDate: string) => Promise<PosReport>;
  onSelectOrder: (order: ErpOrder) => void;
}) {
  const [fromDate, setFromDate] = useState<Date>(() => new Date());
  const [toDate, setToDate] = useState<Date>(() => new Date());
  const [pickerTarget, setPickerTarget] = useState<"from" | "to" | null>(null);
  const [report, setReport] = useState<PosReport | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (from: Date, to: Date) => {
    setLoading(true);
    try {
      const data = await onLoadRange(toDateKey(from), toDateKey(to));
      setReport(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(fromDate, toDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDate, toDate]);

  const summary = report?.summary || {};
  const topItems = report?.top_items || [];
  const orders = report?.orders || report?.recent_orders || [];

  const applyPreset = (daysBack: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - daysBack);
    setFromDate(start);
    setToDate(end);
  };

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => load(fromDate, toDate)}
          tintColor={palette.accent}
          colors={[palette.accent]}
        />
      }
    >
      <View style={styles.rangeRow}>
        <Pressable
          onPress={() => setPickerTarget("from")}
          accessibilityRole="button"
          style={[styles.dateBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="calendar-outline" size={16} color={palette.accent} />
          <View>
            <Text style={[styles.dateLabel, { color: palette.muted }]}>From</Text>
            <Text style={[styles.dateValue, { color: palette.text }, TABULAR_NUMS]}>
              {toDateKey(fromDate)}
            </Text>
          </View>
        </Pressable>

        <Pressable
          onPress={() => setPickerTarget("to")}
          accessibilityRole="button"
          style={[styles.dateBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="calendar-outline" size={16} color={palette.accent} />
          <View>
            <Text style={[styles.dateLabel, { color: palette.muted }]}>To</Text>
            <Text style={[styles.dateValue, { color: palette.text }, TABULAR_NUMS]}>
              {toDateKey(toDate)}
            </Text>
          </View>
        </Pressable>
      </View>

      <View style={styles.presetRow}>
        {[
          { label: "Today", days: 0 },
          { label: "Last 7 days", days: 6 },
          { label: "Last 30 days", days: 29 },
        ].map((preset) => (
          <Pressable
            key={preset.label}
            onPress={() => applyPreset(preset.days)}
            style={[
              styles.presetBtn,
              { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.presetText, { color: palette.text }]}>{preset.label}</Text>
          </Pressable>
        ))}
      </View>

      {pickerTarget && Platform.OS !== "web" ? (
        <DateTimePicker
          value={pickerTarget === "from" ? fromDate : toDate}
          mode="date"
          maximumDate={new Date()}
          onChange={(_, selected) => {
            const target = pickerTarget;
            setPickerTarget(null);
            if (!selected) return;
            if (target === "from") {
              setFromDate(selected);
              if (selected > toDate) setToDate(selected);
            } else {
              setToDate(selected);
              if (selected < fromDate) setFromDate(selected);
            }
          }}
        />
      ) : null}

      {loading && !report ? (
        <>
          <SkeletonBlock palette={palette} height={90} />
          <SkeletonBlock palette={palette} height={160} />
        </>
      ) : (
        <>
          <View style={styles.gridRow}>
            <MetricTile
              palette={palette}
              label="Range revenue"
              value={formatCurrency(summary.revenue || 0)}
              tone="accent"
            />
            <MetricTile
              palette={palette}
              label="Tickets"
              value={summary.total_tickets || 0}
              meta={`Avg ${formatCurrency(summary.average_ticket || 0)}`}
            />
          </View>

          <SectionHeader palette={palette} title="Top items" />
          {topItems.length === 0 ? (
            <EmptyState
              palette={palette}
              icon="fast-food-outline"
              title="No items in range"
              message="Try picking a wider date range to inspect menu performance."
            />
          ) : (
            <AppCard palette={palette} style={{ paddingVertical: 4 }}>
              {topItems.slice(0, 8).map((item, idx) => (
                <ListRow
                  key={`${item.name}-${idx}`}
                  palette={palette}
                  title={item.name}
                  meta={`${item.qty} sold`}
                  rightTitle={formatCurrency(item.revenue)}
                  isLast={idx === Math.min(topItems.length, 8) - 1}
                />
              ))}
            </AppCard>
          )}

          <SectionHeader palette={palette} title="Matching orders" />
          {orders.length === 0 ? (
            <EmptyState
              palette={palette}
              icon="receipt-outline"
              title="No matching orders"
              message="No orders were found between the selected dates."
            />
          ) : (
            <AppCard palette={palette} style={{ paddingVertical: 4 }}>
              {orders.slice(0, 20).map((order, idx) => (
                <ListRow
                  key={String(order.id)}
                  palette={palette}
                  title={order.order_ref || `#${order.id}`}
                  meta={`${order.table_name || order.table_number || "Walk-in"} · ${formatShortDate(order.created_at)}`}
                  rightTitle={formatCurrency(calculateOrderTotal(order))}
                  showChevron
                  isLast={idx === Math.min(orders.length, 20) - 1}
                  onPress={() => onSelectOrder(order)}
                />
              ))}
            </AppCard>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: SPACING.xxl,
  },
  rangeRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  dateBtn: {
    flex: 1,
    minHeight: 54,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  dateLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  dateValue: {
    fontSize: 14,
    fontWeight: "700",
  },
  presetRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  presetBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  presetText: {
    fontSize: 12,
    fontWeight: "600",
  },
  gridRow: {
    flexDirection: "row",
    gap: SPACING.md,
  },
});
