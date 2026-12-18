import { parseSSEChunks } from "@/brain3d/useAskStream";
import { create } from "zustand";
import { api } from "@/lib/api";
export const useChat = create((set, get) => ({
  messages: [],
  currentSessionId: null,
  currentPlan: null,
  isLoading: false,
  isStreaming: false,
  activeAgent: null,
  error: null,
  sendMessage: async (content, options = {}) => {
    const { voiceInput = false, emotionalTone, useStream = false } = options;
    set({ isLoading: true, error: null });
    const tempUserMsgId = `temp-user-${Date.now()}`;
    // Add user message immediately
    const userMessage = {
      id: tempUserMsgId,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
      metadata: { voiceInput, emotionalTone },
    };
    set((state) => ({ messages: [...state.messages, userMessage] }));
    if (useStream) {
      // ── STREAMING mode ────────────────────────────────────────────
      const streamMsgId = `stream-${Date.now()}`;
      const streamMsg = {
        id: streamMsgId,
        role: "assistant",
        content: "",
        createdAt: new Date().toISOString(),
        isStreaming: true,
      };
      set((state) => ({
        messages: [...state.messages, streamMsg],
        isStreaming: true,
      }));
      try {
        const token = localStorage.getItem("auth_token");
        const res = await fetch("/api/chat/stream", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ content, sessionId: get().currentSessionId }),
        });
        if (!res.ok || !res.body)
          throw new Error(`Chat request failed (HTTP ${res.status})`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = parseSSEChunks();
        let accumulated = "";
        let agentInfo = null;
        let completed = false;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const evt of parser.push(
            decoder.decode(value, { stream: true }),
          )) {
            if (evt.type === "error")
              throw new Error(evt.message || "Chat failed");
            if (evt.type === "done") completed = true;
            if (evt.type === "agent") {
              agentInfo = {
                agent: evt.agent,
                agentName: evt.agentName,
                agentRole: evt.agentRole,
                agentColor: "cyber-blue",
              };
              set({ activeAgent: agentInfo });
              set((state) => ({
                messages: state.messages.map((m) =>
                  m.id === streamMsgId ? { ...m, agentInfo: agentInfo } : m,
                ),
              }));
            } else if (evt.type === "token") {
              accumulated += evt.text;
              set((state) => ({
                messages: state.messages.map((m) =>
                  m.id === streamMsgId ? { ...m, content: accumulated } : m,
                ),
              }));
            } else if (evt.type === "done") {
              set((state) => ({
                messages: state.messages.map((m) =>
                  m.id === streamMsgId ? { ...m, isStreaming: false } : m,
                ),
                isStreaming: false,
                currentSessionId: evt.sessionId ?? state.currentSessionId,
              }));
            }
          }
        }
        if (!completed) throw new Error("Chat stream ended early");
      } catch (error) {
        set((state) => ({
          messages: state.messages.filter((m) => m.id !== streamMsgId),
          error: error instanceof Error ? error.message : "Streaming failed",
          isStreaming: false,
        }));
      }
    } else {
      // ── REGULAR mode ──────────────────────────────────────────────
      try {
        const response = await api.post("/api/protected/chat/message", {
          content,
          sessionId: get().currentSessionId,
          voiceInput,
          emotionalTone,
        });
        const data = response ?? {};
        const nextSessionId = data.sessionId ?? get().currentSessionId ?? null;
        const nextPlan = data.agentPlan ?? get().currentPlan ?? null;
        // Extract agent info from response
        const assistantMsg = data.assistantMessage;
        const agentInfo = assistantMsg
          ? {
              agent: assistantMsg.agent || "planner",
              agentName: assistantMsg.agentName || "NEXUS",
              agentRole: assistantMsg.agentRole || "Orchestration",
              agentColor: assistantMsg.agentColor || "cyber-blue",
            }
          : undefined;
        if (agentInfo) set({ activeAgent: agentInfo });
        const normalized = [];
        if (data.userMessage && data.assistantMessage) {
          normalized.push(
            { ...data.userMessage, role: "user" },
            {
              ...data.assistantMessage,
              role: "assistant",
              agentInfo,
              toolCalls: data.assistantMessage.toolCalls || [],
            },
          );
        } else if (Array.isArray(data.messages) && data.messages.length) {
          normalized.push(...data.messages);
        } else {
          normalized.push({
            id: `asst-${Date.now()}`,
            role: "assistant",
            content: "I encountered an issue. Please try again.",
            createdAt: new Date().toISOString(),
          });
        }
        set((state) => ({
          messages: [
            ...state.messages.filter((m) => m.id !== tempUserMsgId),
            ...normalized,
          ],
          currentSessionId: nextSessionId,
          currentPlan: nextPlan,
        }));
      } catch (error) {
        set((state) => ({
          messages: state.messages.filter((m) => m.id !== tempUserMsgId),
          error:
            error instanceof Error ? error.message : "Failed to send message",
        }));
        throw error;
      }
    }
    set({ isLoading: false });
  },
  retryLastMessage: async () => {
    const { messages } = get();
    const lastUserMessage = [...messages]
      .reverse()
      .find((m) => m.role === "user");
    if (lastUserMessage) {
      await get().sendMessage(
        lastUserMessage.content,
        lastUserMessage.metadata,
      );
    }
  },
  approveToolExecution: async (toolRunId) => {
    try {
      set({ isLoading: true, error: null });
      await api.post(`/api/protected/tools/${toolRunId}/approve`);
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : "Failed to approve",
      });
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },
  setCurrentSession: (sessionId) => {
    window.dispatchEvent(new Event("akki-session-reset"));
    set({
      currentSessionId: sessionId,
      messages: [],
      currentPlan: null,
      error: null,
      activeAgent: null,
    });
  },
  clearChat: () => {
    window.dispatchEvent(new Event("akki-session-reset"));
    set({
      messages: [],
      currentSessionId: null,
      currentPlan: null,
      error: null,
      isLoading: false,
      isStreaming: false,
      activeAgent: null,
    });
  },
  addMessage: (message) => {
    set((state) => ({ messages: [...state.messages, message] }));
  },
  updatePlan: (plan) => {
    set({ currentPlan: plan });
  },
  setError: (error) => {
    set({ error });
  },
}));
