import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import api from "../services/api";

export default function CustomerChat() {
  const { conversationId } = useParams();
  const [conv, setConv] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  async function loadChat() {
    setError("");
    try {
      const res = await api.get(`/ops/conversations/${conversationId}/public`);
      setConv(res.data.conversation);
    } catch (err) {
      setError(err.response?.data?.error || "Conversation not found.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadChat();
  }, [conversationId]);

  async function handleSend(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try {
      await api.post(`/ops/conversations/${conversationId}/customer-message`, {
        text: text.trim(),
      });
      setText("");
      await loadChat();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to send message.");
    } finally {
      setSending(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-sm text-slate-500">
        Loading WhatsApp chat...
      </div>
    );
  }

  if (error || !conv) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="bg-white p-6 rounded-xl border border-slate-200 text-sm text-rose-600">
          {error || "Chat unavailable."}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-200 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-lg overflow-hidden flex flex-col h-[640px]">
        <header className="bg-emerald-700 text-white px-4 py-3">
          <div className="font-semibold text-sm">
            Dellivery Support • {conv.brand || "Order"} ({conv.awb})
          </div>
          <div className="text-xs text-emerald-100">
            Status: {conv.status} • Language: {conv.language}
          </div>
        </header>

        <div className="flex-1 p-4 overflow-y-auto bg-[#efeae2] space-y-3">
          {conv.messages.map((m) => {
            const isCustomer = m.sender === "customer";
            return (
              <div
                key={m.id}
                className={`flex ${isCustomer ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[80%] rounded-lg px-3 py-2 text-sm shadow-sm ${
                    isCustomer
                      ? "bg-emerald-100 text-slate-900"
                      : "bg-white text-slate-900"
                  }`}
                >
                  <div>{m.text}</div>
                </div>
              </div>
            );
          })}
        </div>

        {conv.status === "opted_out" ? (
          <div className="p-3 bg-slate-100 text-center text-xs text-slate-500">
            You have opted out of messages (STOP).
          </div>
        ) : (
          <form
            onSubmit={handleSend}
            className="p-3 bg-slate-100 border-t border-slate-200 flex gap-2"
          >
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type your message..."
              className="flex-1 bg-white border border-slate-300 rounded-full px-4 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={sending}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-medium rounded-full cursor-pointer"
            >
              {sending ? "..." : "Send"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
