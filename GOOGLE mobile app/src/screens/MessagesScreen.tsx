import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  ApiError,
  loadMessageConversations,
  loadMessageRecipients,
  loadMessageThread,
  sendMessage,
  startMessageConversation,
  type ApiConfig,
} from "../api/client";
import type { MessageConversation, MessageRecipient, MessageRecord } from "../types/erp";
import { formatTime } from "../utils/business";
import { RADIUS, SPACING, type Palette } from "../theme";
import { EmptyState } from "../components/ui";

export function MessagesScreen({ palette, token }: { palette: Palette; token: string }) {
  const config = useMemo<ApiConfig>(() => ({ token }), [token]);
  const [conversations, setConversations] = useState<MessageConversation[]>([]);
  const [recipients, setRecipients] = useState<MessageRecipient[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState("");
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [recipientId, setRecipientId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const nextConversations = await loadMessageConversations(config);
      setConversations(nextConversations);
      setError("");
      if (activeId) {
        const thread = await loadMessageThread(config, activeId);
        setMessages(thread.messages);
        setCurrentUserId(thread.conversation.current_user_id || "");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError("Your session expired. Sign in again to open messages.");
      else setError(err instanceof Error ? err.message : "Messages could not be loaded.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeId, config]);

  useEffect(() => {
    let active = true;
    loadMessageRecipients(config).then((users) => { if (active) setRecipients(users); }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : "ERP users could not be loaded.");
    });
    return () => { active = false; };
  }, [config]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), activeId ? 6000 : 15000);
    return () => clearInterval(timer);
  }, [refresh, activeId]);

  const openThread = async (conversation: MessageConversation) => {
    setActiveId(conversation.id);
    setRecipientId(null);
    setError("");
    try {
      const thread = await loadMessageThread(config, conversation.id);
      setCurrentUserId(thread.conversation.current_user_id || "");
      setMessages(thread.messages);
      setConversations(await loadMessageConversations(config));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Conversation could not be opened.");
    }
  };

  const chooseRecipient = (recipient: MessageRecipient) => {
    const existing = conversations.find((conversation) =>
      conversation.participants.some((participant) => participant.user_id === recipient.id)
    );
    if (existing) {
      void openThread(existing);
      return;
    }
    setActiveId(null);
    setMessages([]);
    setRecipientId(recipient.id);
  };

  const goBack = () => {
    setActiveId(null);
    setRecipientId(null);
    setMessages([]);
    setError("");
  };

  const onSend = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError("");
    try {
      let conversationId = activeId;
      if (!conversationId && recipientId) {
        conversationId = await startMessageConversation(config, recipientId, body);
      } else if (conversationId) {
        await sendMessage(config, conversationId, body);
      }
      setDraft("");
      if (conversationId) {
        setActiveId(conversationId);
        setRecipientId(null);
        const thread = await loadMessageThread(config, conversationId);
        setCurrentUserId(thread.conversation.current_user_id || "");
        setMessages(thread.messages);
        setConversations(await loadMessageConversations(config));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Message could not be sent.");
    } finally {
      setSending(false);
    }
  };

  const activeConversation = conversations.find((conversation) => conversation.id === activeId);
  const activeRecipient = recipients.find((recipient) => recipient.id === recipientId);
  const title = activeConversation?.display_name || activeRecipient?.display_name || "Messages";

  const header = (
    <View style={styles.heading}>
      {(activeId || recipientId) ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Back to conversations" onPress={goBack} style={[styles.backButton, { borderColor: palette.border }]}>
          <Ionicons name="arrow-back" size={20} color={palette.text} />
        </Pressable>
      ) : null}
      <View style={styles.headingCopy}>
        <Text style={[styles.title, { color: palette.text }]}>{activeId || recipientId ? title : "Messages"}</Text>
        <Text style={[styles.subtitle, { color: palette.muted }]}>{activeId || recipientId ? "Direct ERP conversation" : "Private conversations with ERP users"}</Text>
      </View>
      {!activeId && !recipientId ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Start a new conversation" onPress={() => setRecipientId("new")} style={[styles.newButton, { backgroundColor: palette.accent }]}>
          <Ionicons name="create-outline" size={17} color={palette.accentText} />
          <Text style={[styles.newButtonText, { color: palette.accentText }]}>New</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const threadMode = !!activeId || (!!recipientId && recipientId !== "new");

  return (
    <KeyboardAvoidingView style={[styles.root, { backgroundColor: palette.bg }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      {header}
      <Text style={[styles.separationNote, { color: palette.muted, backgroundColor: palette.surfaceAlt }]}>
        <Ionicons name="chatbubble-ellipses-outline" size={14} color={palette.accent} />  Messages are conversations. System alerts stay in Alerts.
      </Text>
      {!!error && <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger, backgroundColor: palette.dangerSoft }]}>{error}</Text>}

      {recipientId === "new" ? (
        <FlatList
          data={recipients}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} tintColor={palette.accent} />}
          ListHeaderComponent={<Text style={[styles.sectionTitle, { color: palette.muted }]}>Choose an ERP user</Text>}
          ListEmptyComponent={<EmptyState palette={palette} icon="people-outline" title="No other ERP users" message="Active user accounts will appear here." />}
          renderItem={({ item }) => (
            <Pressable onPress={() => chooseRecipient(item)} style={[styles.row, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <View style={[styles.avatar, { backgroundColor: palette.accentSoft }]}><Ionicons name="person-outline" size={19} color={palette.accent} /></View>
              <View style={styles.rowCopy}><Text style={[styles.rowTitle, { color: palette.text }]}>{item.display_name}</Text><Text style={[styles.rowMeta, { color: palette.muted }]}>{item.roles?.join(" · ") || "ERP user"}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={palette.muted} />
            </Pressable>
          )}
        />
      ) : threadMode ? (
        <>
          <FlatList
            style={styles.thread}
            data={messages}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.threadContent}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} tintColor={palette.accent} />}
            ListEmptyComponent={<EmptyState palette={palette} icon="chatbubble-ellipses-outline" title="Start the conversation" message="Send a message to this ERP user." />}
            renderItem={({ item }) => {
              const mine = !!currentUserId && item.sender_user_id === currentUserId;
              return (
                <View style={[styles.messageRow, mine ? styles.messageMine : styles.messageTheirs]}>
                  <View style={[styles.bubble, { backgroundColor: mine ? palette.accent : palette.surface, borderColor: palette.border }]}>
                    <Text style={[styles.bubbleText, { color: mine ? palette.accentText : palette.text }]}>{item.body}</Text>
                    <Text style={[styles.messageTime, { color: mine ? palette.accentText : palette.muted }]}>{formatTime(item.created_at)}</Text>
                  </View>
                </View>
              );
            }}
          />
          <View style={[styles.composer, { backgroundColor: palette.surface, borderTopColor: palette.border }]}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Write a message…"
              placeholderTextColor={palette.muted}
              multiline
              maxLength={4000}
              style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.bg }]}
              accessibilityLabel="Message text"
            />
            <Pressable disabled={!draft.trim() || sending} onPress={() => void onSend()} accessibilityRole="button" accessibilityLabel="Send message" style={[styles.sendButton, { backgroundColor: palette.accent, opacity: !draft.trim() || sending ? 0.5 : 1 }]}>
              {sending ? <ActivityIndicator color={palette.accentText} size="small" /> : <Ionicons name="send" size={18} color={palette.accentText} />}
            </Pressable>
          </View>
        </>
      ) : loading ? (
        <View style={styles.loading}><ActivityIndicator color={palette.accent} /><Text style={[styles.loadingText, { color: palette.muted }]}>Loading conversations…</Text></View>
      ) : (
        <FlatList
          data={conversations}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} tintColor={palette.accent} />}
          ListEmptyComponent={<EmptyState palette={palette} icon="chatbubbles-outline" title="No conversations yet" message="Start a private conversation with an ERP user. Alerts and operational notices are shown separately." />}
          renderItem={({ item }) => (
            <Pressable onPress={() => void openThread(item)} style={[styles.row, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <View style={[styles.avatar, { backgroundColor: palette.accentSoft }]}><Ionicons name="person-outline" size={19} color={palette.accent} /></View>
              <View style={styles.rowCopy}><Text style={[styles.rowTitle, { color: palette.text }]}>{item.display_name}</Text><Text numberOfLines={1} style={[styles.rowMeta, { color: palette.muted }]}>{item.last_message?.body || "No messages yet"}</Text></View>
              <View style={styles.rowRight}><Text style={[styles.rowMeta, { color: palette.muted }]}>{formatTime(item.last_message?.created_at || item.updated_at)}</Text>{item.unread_count > 0 ? <View style={[styles.unreadBadge, { backgroundColor: palette.danger }]}><Text style={styles.unreadText}>{item.unread_count > 9 ? "9+" : item.unread_count}</Text></View> : null}</View>
            </Pressable>
          )}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  heading: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md },
  headingCopy: { flex: 1 },
  title: { fontSize: 20, fontWeight: "800" },
  subtitle: { marginTop: 3, fontSize: 12 },
  backButton: { width: 38, height: 38, borderWidth: 1, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
  newButton: { minHeight: 38, borderRadius: RADIUS.md, paddingHorizontal: 12, flexDirection: "row", gap: 5, alignItems: "center" },
  newButtonText: { fontSize: 13, fontWeight: "800" },
  separationNote: { marginHorizontal: SPACING.lg, marginBottom: SPACING.sm, paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, borderRadius: RADIUS.md, fontSize: 11, overflow: "hidden" },
  error: { marginHorizontal: SPACING.lg, marginBottom: SPACING.sm, padding: SPACING.sm, borderRadius: RADIUS.sm, fontSize: 12 },
  list: { padding: SPACING.lg, gap: SPACING.sm, paddingBottom: SPACING.xxl },
  sectionTitle: { fontSize: 12, fontWeight: "800", marginBottom: SPACING.xs },
  row: { minHeight: 72, borderWidth: 1, borderRadius: RADIUS.lg, padding: SPACING.md, flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 14, fontWeight: "800" },
  rowMeta: { fontSize: 11, marginTop: 4 },
  rowRight: { alignItems: "flex-end", gap: 5 },
  unreadBadge: { minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  unreadText: { color: "#fff", fontSize: 10, fontWeight: "900" },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: SPACING.sm },
  loadingText: { fontSize: 13 },
  thread: { flex: 1 },
  threadContent: { padding: SPACING.lg, gap: SPACING.sm, flexGrow: 1, justifyContent: "flex-end" },
  messageRow: { width: "100%", flexDirection: "row" },
  messageMine: { justifyContent: "flex-end" },
  messageTheirs: { justifyContent: "flex-start" },
  bubble: { maxWidth: "84%", paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, borderRadius: RADIUS.lg, borderWidth: 1, gap: 4 },
  bubbleText: { fontSize: 14, lineHeight: 20 },
  messageTime: { fontSize: 10, alignSelf: "flex-end" },
  composer: { borderTopWidth: 1, flexDirection: "row", alignItems: "flex-end", gap: SPACING.sm, padding: SPACING.md },
  input: { flex: 1, minHeight: 44, maxHeight: 110, borderWidth: 1, borderRadius: RADIUS.lg, paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, fontSize: 14 },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
