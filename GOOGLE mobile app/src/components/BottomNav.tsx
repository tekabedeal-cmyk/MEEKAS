import React from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import type { ScreenKey } from "../types/erp";
import { TABULAR_NUMS, type Palette } from "../theme";

interface TabDef {
  key: ScreenKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
  badge?: number;
}

const SECONDARY_SCREENS: ScreenKey[] = [
  "waiters",
  "cancellations",
  "sessions",
  "finances",
  "salesDetails",
  "hr",
  "alerts",
  "messages",
];

export function BottomNav({
  palette,
  activeScreen,
  pendingBanks,
  pendingCancels,
  activeKds,
  bottomInset = 0,
  onSelect,
}: {
  palette: Palette;
  activeScreen: ScreenKey;
  pendingBanks: number;
  pendingCancels: number;
  activeKds: number;
  bottomInset?: number;
  onSelect: (screen: ScreenKey) => void;
}) {
  const isMoreActive = activeScreen === "more" || SECONDARY_SCREENS.includes(activeScreen);

  const tabs: TabDef[] = [
    { key: "home", label: "Home", icon: "home-outline", activeIcon: "home" },
    { key: "orders", label: "Orders", icon: "receipt-outline", activeIcon: "receipt" },
    {
      key: "banks",
      label: "Banks",
      icon: "wallet-outline",
      activeIcon: "wallet",
      badge: pendingBanks,
    },
    {
      key: "kds",
      label: "KDS",
      icon: "tv-outline",
      activeIcon: "tv",
      badge: activeKds,
    },
    {
      key: "more",
      label: "More",
      icon: "grid-outline",
      activeIcon: "grid",
      badge: pendingCancels,
    },
  ];

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          paddingBottom: Math.max(bottomInset, 8),
        },
      ]}
    >
      {tabs.map((tab) => {
        const active = tab.key === "more" ? isMoreActive : activeScreen === tab.key;
        const color = active ? palette.accent : palette.muted;
        const badgeTone = tab.key === "kds" ? palette.accent : palette.danger;

        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={tab.label}
            onPress={() => {
              if (Platform.OS !== "web") {
                Haptics.selectionAsync().catch(() => {});
              }
              onSelect(tab.key);
            }}
            style={styles.tab}
          >
            <View style={styles.iconWrap}>
              <Ionicons name={active ? tab.activeIcon : tab.icon} size={22} color={color} />
              {tab.badge && tab.badge > 0 ? (
                <View style={[styles.badge, { backgroundColor: badgeTone }]}>
                  <Text
                    style={[
                      styles.badgeText,
                      { color: tab.key === "kds" ? palette.accentText : "#FFFFFF" },
                      TABULAR_NUMS,
                    ]}
                  >
                    {tab.badge > 99 ? "99+" : tab.badge}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.label, { color, fontWeight: active ? "700" : "500" }]}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    paddingHorizontal: 6,
  },
  tab: {
    flex: 1,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  iconWrap: {
    width: 32,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: -4,
    right: -10,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
  label: {
    fontSize: 11,
  },
});
