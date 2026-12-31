import React from "react";
import { ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ScreenKey } from "../types/erp";
import { SPACING, type Palette, type ThemeMode } from "../theme";
import { AppCard, ListRow, SectionHeader } from "../components/ui";

export function MoreScreen({
  palette,
  themeMode,
  pendingCancels,
  activeAlerts,
  unreadMessages,
  onNavigate,
  onToggleTheme,
  onSignOut,
}: {
  palette: Palette;
  themeMode: ThemeMode;
  pendingCancels: number;
  activeAlerts: number;
  unreadMessages: number;
  onNavigate: (screen: ScreenKey) => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <SectionHeader palette={palette} title="Operations" />
      <AppCard palette={palette} style={{ paddingVertical: 4 }}>
        <ListRow
          palette={palette}
          left={<Ionicons name="shield-checkmark-outline" size={20} color={palette.danger} />}
          title="Cancellations"
          meta="Approve or reject void requests"
          badgeCount={pendingCancels}
          showChevron
          onPress={() => onNavigate("cancellations")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="people-outline" size={20} color={palette.accent} />}
          title="Waiters"
          meta="Rankings, revenue & tips"
          showChevron
          onPress={() => onNavigate("waiters")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="cash-outline" size={20} color={palette.accent} />}
          title="Cash sessions"
          meta="Register floats & drawer checks"
          showChevron
          onPress={() => onNavigate("sessions")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="stats-chart-outline" size={20} color={palette.accent} />}
          title="Finances"
          meta="Daily, weekly & monthly reports"
          showChevron
          onPress={() => onNavigate("finances")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="calendar-outline" size={20} color={palette.accent} />}
          title="Sales details"
          meta="Custom date ranges & top items"
          showChevron
          onPress={() => onNavigate("salesDetails")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="restaurant-outline" size={20} color={palette.accent} />}
          title="F&B performance"
          meta="Food and beverage sales mix"
          showChevron
          onPress={() => onNavigate("foodBeverage")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="cube-outline" size={20} color={palette.accent} />}
          title="Inventory report"
          meta="Stock value, low stock & critical items"
          showChevron
          onPress={() => onNavigate("inventory")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="id-card-outline" size={20} color={palette.accent} />}
          title="HR & Attendance"
          meta="Team roster & shift status"
          showChevron
          onPress={() => onNavigate("hr")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="chatbubbles-outline" size={20} color={palette.accent} />}
          title="Messages"
          meta="Private conversations with ERP users"
          badgeCount={unreadMessages}
          showChevron
          onPress={() => onNavigate("messages")}
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="notifications-outline" size={20} color={palette.accent} />}
          title="Alerts"
          meta="Current ERP issues needing attention"
          badgeCount={activeAlerts}
          showChevron
          isLast
          onPress={() => onNavigate("alerts")}
        />
      </AppCard>

      <SectionHeader palette={palette} title="Preferences" />
      <AppCard palette={palette} style={{ paddingVertical: 4 }}>
        <ListRow
          palette={palette}
          left={
            <Ionicons
              name={themeMode === "dark" ? "moon" : "sunny-outline"}
              size={20}
              color={palette.accent}
            />
          }
          title="Dark appearance"
          meta={themeMode === "dark" ? "Warm charcoal theme active" : "Warm stone light theme active"}
          right={
            <Switch
              value={themeMode === "dark"}
              onValueChange={onToggleTheme}
              trackColor={{ false: palette.border, true: palette.accent }}
              thumbColor="#FFFFFF"
            />
          }
        />
        <ListRow
          palette={palette}
          left={<Ionicons name="log-out-outline" size={20} color={palette.danger} />}
          title="Sign out"
          meta="Lock admin app and return to PIN screen"
          isLast
          onPress={onSignOut}
        />
      </AppCard>

      <View style={styles.footer}>
        <Text style={[styles.footerText, { color: palette.muted }]}>
          MEEKA&apos;S ERP Admin v2 · Isolated Android redesign
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: SPACING.lg,
    gap: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  footer: {
    paddingVertical: SPACING.lg,
    alignItems: "center",
  },
  footerText: {
    fontSize: 12,
  },
});
