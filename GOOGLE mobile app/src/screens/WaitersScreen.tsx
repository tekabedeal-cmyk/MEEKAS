import React, { useEffect, useState } from "react";
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { PosReport, ReportPeriod, WaiterTotal } from "../types/erp";
import { formatCurrency } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import {
  AppCard,
  EmptyState,
  FilterBar,
  ListRow,
  SkeletonBlock,
} from "../components/ui";

const PERIODS: ReportPeriod[] = ["daily", "weekly", "monthly"];

export function WaitersScreen({
  palette,
  initialReport,
  onLoadPeriod,
}: {
  palette: Palette;
  initialReport?: PosReport | null;
  onLoadPeriod: (period: ReportPeriod) => Promise<PosReport>;
}) {
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [sortBy, setSortBy] = useState<"revenue" | "orders">("revenue");
  const [report, setReport] = useState<PosReport | null>(initialReport || null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<WaiterTotal | null>(null);

  const load = async (next: ReportPeriod) => {
    setLoading(true);
    try {
      const data = await onLoadPeriod(next);
      setReport(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(period);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  const waiters = [...(report?.waiter_totals || [])].sort(
    (a, b) => sortBy === "revenue"
      ? Number(b.revenue || 0) - Number(a.revenue || 0)
      : Number(b.orders || 0) - Number(a.orders || 0)
  );
  const totalRevenue = waiters.reduce((sum, w) => sum + Number(w.revenue || 0), 0);

  return (
    <View style={styles.container}>
      <View style={styles.filterWrap}>
        <FilterBar
          palette={palette}
          options={PERIODS}
          value={period}
          onChange={setPeriod}
        />
      </View>

      <View
        accessibilityRole="tablist"
        accessibilityLabel="Rank waiters by"
        style={[styles.sortBar, { backgroundColor: palette.surfaceAlt }]}
      >
        {([
          ["revenue", "Revenue"],
          ["orders", "Orders served"],
        ] as const).map(([value, label]) => {
          const active = sortBy === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setSortBy(value)}
              style={[
                styles.sortOption,
                active && { backgroundColor: palette.surface },
              ]}
            >
              <Text
                style={[
                  styles.sortLabel,
                  { color: active ? palette.text : palette.muted },
                  active && styles.sortLabelActive,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => load(period)}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        }
      >
        {loading && !report ? (
          <>
            <SkeletonBlock palette={palette} height={64} />
            <SkeletonBlock palette={palette} height={64} />
            <SkeletonBlock palette={palette} height={64} />
          </>
        ) : waiters.length === 0 ? (
          <EmptyState
            palette={palette}
            icon="people-outline"
            title="No waiter sales yet"
            message={`No completed orders attributed to waiters for the ${period} period.`}
          />
        ) : (
          <AppCard palette={palette} style={{ paddingVertical: 4 }}>
            {waiters.map((w, idx) => {
              const avg = w.orders > 0 ? w.revenue / w.orders : 0;
              return (
                <ListRow
                  key={`${w.name}-${idx}`}
                  palette={palette}
                  left={
                    <View
                      style={[
                        styles.rankBadge,
                        { backgroundColor: idx < 3 ? palette.accentSoft : palette.surfaceAlt },
                      ]}
                    >
                      {idx < 3 && (
                        <Ionicons
                          name="trophy"
                          size={12}
                          color={idx === 0 ? "#C99510" : idx === 1 ? "#8793A0" : "#A66A3F"}
                        />
                      )}
                      <Text
                        style={[
                          styles.rankText,
                          { color: idx < 3 ? palette.text : palette.muted },
                          TABULAR_NUMS,
                        ]}
                      >
                        {idx + 1}
                      </Text>
                    </View>
                  }
                  title={w.name}
                  meta={sortBy === "revenue"
                    ? `${w.orders} orders · Avg ${formatCurrency(avg)}`
                    : `${formatCurrency(w.revenue)} revenue · Avg ${formatCurrency(avg)}`}
                  rightTitle={sortBy === "revenue" ? formatCurrency(w.revenue) : `${w.orders} orders`}
                  rightMeta={sortBy === "revenue"
                    ? (w.tips ? `Tips ${formatCurrency(w.tips)}` : undefined)
                    : "Orders served"}
                  showChevron
                  isLast={idx === waiters.length - 1}
                  onPress={() => setSelected(w)}
                />
              );
            })}
          </AppCard>
        )}
      </ScrollView>

      <Modal
        visible={Boolean(selected)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelected(null)} />
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={[styles.handle, { backgroundColor: palette.border }]} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetTitle, { color: palette.text }]}>
                  {selected?.name}
                </Text>
                <Text style={[styles.sheetMeta, { color: palette.muted }]}>
                  {period.charAt(0).toUpperCase() + period.slice(1)} summary
                </Text>
              </View>
              <Pressable onPress={() => setSelected(null)} hitSlop={10}>
                <Ionicons name="close" size={22} color={palette.muted} />
              </Pressable>
            </View>

            {selected ? (
              <View style={styles.statsList}>
                <View style={[styles.statRow, { borderBottomColor: palette.border }]}>
                  <Text style={[styles.statLabel, { color: palette.muted }]}>Total revenue</Text>
                  <Text style={[styles.statValue, { color: palette.text }, TABULAR_NUMS]}>
                    {formatCurrency(selected.revenue)}
                  </Text>
                </View>
                <View style={[styles.statRow, { borderBottomColor: palette.border }]}>
                  <Text style={[styles.statLabel, { color: palette.muted }]}>Orders served</Text>
                  <Text style={[styles.statValue, { color: palette.text }, TABULAR_NUMS]}>
                    {selected.orders}
                  </Text>
                </View>
                <View style={[styles.statRow, { borderBottomColor: palette.border }]}>
                  <Text style={[styles.statLabel, { color: palette.muted }]}>Average ticket</Text>
                  <Text style={[styles.statValue, { color: palette.text }, TABULAR_NUMS]}>
                    {formatCurrency(selected.orders > 0 ? selected.revenue / selected.orders : 0)}
                  </Text>
                </View>
                <View style={[styles.statRow, { borderBottomColor: palette.border }]}>
                  <Text style={[styles.statLabel, { color: palette.muted }]}>Share of sales</Text>
                  <Text style={[styles.statValue, { color: palette.accent }, TABULAR_NUMS]}>
                    {totalRevenue > 0 ? `${Math.round((selected.revenue / totalRevenue) * 100)}%` : "0%"}
                  </Text>
                </View>
                <View style={[styles.statRow, { borderBottomWidth: 0 }]}>
                  <Text style={[styles.statLabel, { color: palette.muted }]}>Tips recorded</Text>
                  <Text style={[styles.statValue, { color: palette.ok }, TABULAR_NUMS]}>
                    {formatCurrency(selected.tips || 0)}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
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
  sortBar: {
    flexDirection: "row",
    alignSelf: "flex-start",
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xs,
    padding: 3,
    borderRadius: RADIUS.md,
    gap: 2,
  },
  sortOption: {
    minHeight: 34,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  sortLabel: { fontSize: 12, fontWeight: "600" },
  sortLabelActive: { fontWeight: "700" },
  content: {
    padding: SPACING.lg,
    paddingTop: SPACING.sm,
    gap: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  rankBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    gap: 0,
  },
  rankText: {
    fontSize: 13,
    fontWeight: "700",
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderTopWidth: 1,
    padding: SPACING.xl,
    paddingBottom: SPACING.xxl,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: SPACING.md,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: SPACING.md,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: "700",
  },
  sheetMeta: {
    fontSize: 13,
    marginTop: 2,
  },
  statsList: {
    marginTop: SPACING.xs,
  },
  statRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statLabel: {
    fontSize: 14,
  },
  statValue: {
    fontSize: 15,
    fontWeight: "700",
  },
});
