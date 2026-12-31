import React, { useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { PosReport, ReportPeriod } from "../types/erp";
import { formatCurrency } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { AppCard, EmptyState, FilterBar, MetricTile, SectionHeader, SkeletonBlock } from "../components/ui";

const PERIODS: ReportPeriod[] = ["daily", "weekly", "monthly"];
const BEVERAGE_CATEGORY = /(beverage|drink|juice|smoothie|shake|coffee|tea|mojito|water|soda|frappe|latte|espresso|cappuccino)/i;

type ItemSales = { name: string; category: string; quantity: number; revenue: number };
type CategorySales = { name: string; revenue: number; quantity: number };

export function FoodBeverageScreen({
  palette,
  onLoadPeriod,
}: {
  palette: Palette;
  onLoadPeriod: (period: ReportPeriod) => Promise<PosReport>;
}) {
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [report, setReport] = useState<PosReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = async (selectedPeriod: ReportPeriod) => {
    setLoading(true);
    setError("");
    try {
      setReport(await onLoadPeriod(selectedPeriod));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load F&B performance.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(period);
    // Period changes are the only trigger; the callback is supplied by the app shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  const performance = useMemo(() => {
    const items = new Map<string, ItemSales>();
    const categories = new Map<string, CategorySales>();
    for (const order of report?.orders || report?.recent_orders || []) {
      for (const item of order.items || []) {
        if (item.is_cancelled) continue;
        const category = String(item.category_label || item.category || "Uncategorised").trim() || "Uncategorised";
        const quantity = Number(item.qty || 0);
        const revenue = Math.round(Number(item.price || 0) * quantity * (1 - Number(item.discount || 0) / 100) * 100) / 100;
        if (!Number.isFinite(revenue) || !Number.isFinite(quantity)) continue;

        const itemKey = `${category.toLowerCase()}\u0000${item.name}`;
        const itemEntry = items.get(itemKey) || { name: item.name, category, quantity: 0, revenue: 0 };
        itemEntry.quantity += quantity;
        itemEntry.revenue += revenue;
        items.set(itemKey, itemEntry);

        const categoryKey = category.toLowerCase();
        const categoryEntry = categories.get(categoryKey) || { name: category, revenue: 0, quantity: 0 };
        categoryEntry.revenue += revenue;
        categoryEntry.quantity += quantity;
        categories.set(categoryKey, categoryEntry);
      }
    }

    const allCategories = Array.from(categories.values()).sort((a, b) => b.revenue - a.revenue);
    const foodCategories = allCategories.filter((category) => !BEVERAGE_CATEGORY.test(category.name) && category.name !== "Uncategorised");
    const beverageCategories = allCategories.filter((category) => BEVERAGE_CATEGORY.test(category.name));
    const unclassifiedCategories = allCategories.filter((category) => category.name === "Uncategorised");
    const foodNames = new Set(foodCategories.map((category) => category.name.toLowerCase()));
    const beverageNames = new Set(beverageCategories.map((category) => category.name.toLowerCase()));
    const allItems = Array.from(items.values()).sort((a, b) => b.revenue - a.revenue);
    const foodItems = allItems.filter((item) => foodNames.has(item.category.toLowerCase()));
    const beverageItems = allItems.filter((item) => beverageNames.has(item.category.toLowerCase()));
    const foodRevenue = foodCategories.reduce((sum, category) => sum + category.revenue, 0);
    const beverageRevenue = beverageCategories.reduce((sum, category) => sum + category.revenue, 0);
    const unclassifiedRevenue = unclassifiedCategories.reduce((sum, category) => sum + category.revenue, 0);
    const total = foodRevenue + beverageRevenue + unclassifiedRevenue;
    return { allCategories, foodCategories, beverageCategories, unclassifiedCategories, foodItems, beverageItems, foodRevenue, beverageRevenue, unclassifiedRevenue, total };
  }, [report]);

  return (
    <View style={styles.container}>
      <View style={styles.filterWrap}>
        <FilterBar palette={palette} options={PERIODS} value={period} onChange={setPeriod} />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => void load(period)} tintColor={palette.accent} colors={[palette.accent]} />
        }
      >
        {loading && !report ? (
          <><SkeletonBlock palette={palette} height={112} /><SkeletonBlock palette={palette} height={190} /></>
        ) : error ? (
          <EmptyState palette={palette} icon="cloud-offline-outline" title="F&B report unavailable" message={error} />
        ) : performance.allCategories.length === 0 ? (
          <EmptyState palette={palette} icon="restaurant-outline" title="No F&B sales in this period" message="Food and beverage sales will appear here once the ERP has matching completed POS sales." />
        ) : (
          <>
            <View style={styles.metricsRow}>
              <MetricTile palette={palette} label="Food sales" value={formatCurrency(performance.foodRevenue)} tone="accent" />
              <MetricTile palette={palette} label="Beverage sales" value={formatCurrency(performance.beverageRevenue)} tone="ok" />
            </View>
            <AppCard palette={palette} style={styles.totalCard}>
              <Text style={[styles.totalLabel, { color: palette.muted }]}>F&B sales total · {period}</Text>
              <Text style={[styles.totalValue, { color: palette.text }, TABULAR_NUMS]}>{formatCurrency(performance.total)}</Text>
              <Text style={[styles.totalMeta, { color: palette.muted }]}>
                {performance.total > 0 ? `${Math.round((performance.foodRevenue / performance.total) * 100)}% food · ${Math.round((performance.beverageRevenue / performance.total) * 100)}% beverages` : "No classified sales"}
              </Text>
            </AppCard>

            <SectionHeader palette={palette} title="Category sales mix" />
            <AppCard palette={palette} style={styles.categoryCard}>
              {performance.allCategories.map((category, index) => {
                const share = performance.total > 0 ? Math.max(2, Math.round((category.revenue / performance.total) * 100)) : 0;
                const beverage = BEVERAGE_CATEGORY.test(category.name);
                return (
                  <View key={category.name} style={index < performance.allCategories.length - 1 ? styles.categoryRow : undefined}>
                    <View style={styles.categoryLine}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.categoryName, { color: palette.text }]}>{category.name}</Text>
                        <Text style={[styles.categoryMeta, { color: palette.muted }]}>{category.quantity.toLocaleString()} items · {beverage ? "Beverage" : category.name === "Uncategorised" ? "Needs category" : "Food"}</Text>
                      </View>
                      <Text style={[styles.categoryRevenue, { color: palette.text }, TABULAR_NUMS]}>{formatCurrency(category.revenue)}</Text>
                    </View>
                    <View style={[styles.track, { backgroundColor: palette.surfaceAlt }]}>
                      <View style={[styles.fill, { width: `${share}%`, backgroundColor: beverage ? palette.ok : palette.accent }]} />
                    </View>
                  </View>
                );
              })}
            </AppCard>

            <View style={styles.itemSection}>
              <View style={styles.itemColumn}>
                <SectionHeader palette={palette} title="Top food" />
                <AppCard palette={palette} style={styles.itemCard}>
                  {performance.foodItems.slice(0, 5).map((item) => (
                    <View key={`${item.category}-${item.name}`} style={styles.itemRow}>
                      <Text numberOfLines={1} style={[styles.itemName, { color: palette.text }]}>{item.name}</Text>
                      <Text style={[styles.itemMeta, { color: palette.muted }]}>{item.quantity.toLocaleString()} sold</Text>
                      <Text style={[styles.itemRevenue, { color: palette.text }, TABULAR_NUMS]}>{formatCurrency(item.revenue)}</Text>
                    </View>
                  ))}
                  {performance.foodItems.length === 0 ? <Text style={[styles.emptySegment, { color: palette.muted }]}>No food categories found.</Text> : null}
                </AppCard>
              </View>
              <View style={styles.itemColumn}>
                <SectionHeader palette={palette} title="Top beverages" />
                <AppCard palette={palette} style={styles.itemCard}>
                  {performance.beverageItems.slice(0, 5).map((item) => (
                    <View key={`${item.category}-${item.name}`} style={styles.itemRow}>
                      <Text numberOfLines={1} style={[styles.itemName, { color: palette.text }]}>{item.name}</Text>
                      <Text style={[styles.itemMeta, { color: palette.muted }]}>{item.quantity.toLocaleString()} sold</Text>
                      <Text style={[styles.itemRevenue, { color: palette.text }, TABULAR_NUMS]}>{formatCurrency(item.revenue)}</Text>
                    </View>
                  ))}
                  {performance.beverageItems.length === 0 ? <Text style={[styles.emptySegment, { color: palette.muted }]}>No beverage categories found.</Text> : null}
                </AppCard>
              </View>
            </View>
            {performance.unclassifiedRevenue > 0 ? (
              <Text style={[styles.footerNote, { color: palette.muted }]}>
                Uncategorised sales ({formatCurrency(performance.unclassifiedRevenue)}) are included in the total but not assigned to food or beverages.
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  filterWrap: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm, paddingBottom: SPACING.xs },
  content: { padding: SPACING.lg, paddingTop: SPACING.sm, gap: SPACING.md, paddingBottom: SPACING.xxl },
  metricsRow: { flexDirection: "row", gap: SPACING.md },
  totalCard: { gap: 5 },
  totalLabel: { fontSize: 12, fontWeight: "600" },
  totalValue: { fontSize: 28, fontWeight: "800" },
  totalMeta: { fontSize: 12 },
  categoryCard: { gap: SPACING.md },
  categoryRow: { paddingBottom: SPACING.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#ddd7ce" },
  categoryLine: { flexDirection: "row", alignItems: "center", gap: SPACING.md },
  categoryName: { fontSize: 14, fontWeight: "700" },
  categoryMeta: { fontSize: 11, marginTop: 2 },
  categoryRevenue: { fontSize: 14, fontWeight: "700" },
  track: { height: 7, borderRadius: RADIUS.pill, overflow: "hidden", marginTop: 8 },
  fill: { height: 7, borderRadius: RADIUS.pill },
  itemSection: { gap: SPACING.md },
  itemColumn: { gap: SPACING.xs },
  itemCard: { gap: SPACING.sm },
  itemRow: { gap: 3, paddingBottom: SPACING.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#ddd7ce" },
  itemName: { fontSize: 13, fontWeight: "700" },
  itemMeta: { fontSize: 11 },
  itemRevenue: { fontSize: 13, fontWeight: "700" },
  emptySegment: { fontSize: 12, paddingVertical: SPACING.sm },
  footerNote: { fontSize: 11, lineHeight: 16 },
});
