import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import api from "../services/api";

export default function ShipmentDetail() {
  const { id } = useParams();
  const [shipment, setShipment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);

  async function loadDetail() {
    setError("");
    try {
      const res = await api.get(`/ops/shipments/${id}`);
      setShipment(res.data.shipment);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load shipment details.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDetail();
  }, [id]);

  if (loading) {
    return <div className="text-sm text-slate-500">Loading conversation...</div>;
  }

  if (error || !shipment) {
    return (
      <div className="bg-rose-50 border border-rose-200 text-rose-700 p-4 rounded-xl text-sm">
        {error || "Shipment not found."}
      </div>
    );
  }

  const activeConv = shipment.conversations?.[0] || null;
  const messages = activeConv?.messages || [];

  async function handleStartChat() {
    await api.post(`/ops/shipments/${shipment.id}/start-chat`);
    await loadDetail();
  }

  async function handleToggleTakeover() {
    if (!activeConv) return;
    await api.post(`/ops/conversations/${activeConv.id}/takeover`, {
      humanTakeover: !activeConv.humanTakeover,
    });
    await loadDetail();
  }

  async function handleReminder() {
    if (!activeConv) return;
    await api.post(`/ops/conversations/${activeConv.id}/reminder`);
    await loadDetail();
  }

  async function handleSend(e) {
    e.preventDefault();
    if (!inputText.trim() || !activeConv) return;

    setSending(true);
    try {
      const endpoint = activeConv.humanTakeover
        ? `/ops/conversations/${activeConv.id}/reply`
        : `/ops/conversations/${activeConv.id}/customer-message`;

      await api.post(endpoint, { text: inputText.trim() });
      setInputText("");
      await loadDetail();
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/shipments" className="text-sm text-blue-600 font-medium">
          ← Back to Shipments
        </Link>
        {activeConv && (
          <Link
            to={`/chat/${activeConv.id}`}
            target="_blank"
            className="text-xs text-slate-600 hover:text-blue-600 underline"
          >
            Open Customer Chat View ↗
          </Link>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Shipment Details, Structured Outcome & Timeline */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-2 text-sm">
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-bold font-mono text-slate-900">
                {shipment.awb}
              </h2>
              <span className="px-2.5 py-1 rounded-full bg-blue-100 text-blue-800 text-xs font-medium">
                {shipment.status}
              </span>
            </div>
            <p>
              <strong>Customer:</strong> {shipment.customerName} (
              {shipment.customerPhone})
            </p>
            <p>
              <strong>Brand:</strong> {shipment.brand} • <strong>COD:</strong> ₹
              {shipment.codAmount} ({shipment.paymentMode})
            </p>
            <p>
              <strong>Reason:</strong> {shipment.reasonCode}
            </p>
            <p className="text-slate-600">
              <strong>Address:</strong> {shipment.addressLine1}, {shipment.city}{" "}
              - {shipment.pincode}
            </p>
          </div>

          {/* Structured Outcome */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 text-sm">
            <h3 className="text-sm font-semibold text-slate-800 mb-2">
              Structured Outcome
            </h3>
            {shipment.resolvedAction ? (
              <div className="space-y-1 text-xs">
                <div>
                  <strong>Action:</strong>{" "}
                  <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded">
                    {shipment.resolvedAction}
                  </span>
                </div>
                {shipment.resolvedAction === "reattempt" && (
                  <p className="text-slate-500">
                    Reattempt scheduled in TMS (not yet delivered).
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                No confirmed TMS outcome yet.
              </p>
            )}
          </div>

          {/* Timeline */}
          <div className="bg-white p-5 rounded-xl border border-slate-200">
            <h3 className="text-sm font-semibold text-slate-800 mb-3">
              Shipment Timeline
            </h3>
            {shipment.timelineEvents?.length ? (
              <div className="space-y-3 text-xs">
                {shipment.timelineEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="border-l-2 border-blue-600 pl-3 py-0.5"
                  >
                    <div className="font-semibold text-slate-800">
                      {ev.eventType}
                    </div>
                    <div className="text-slate-600">{ev.description}</div>
                    <div className="text-slate-400">
                      {new Date(ev.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">No timeline events yet.</p>
            )}
          </div>
        </div>

        {/* Right: Conversation Management + WhatsApp View */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 flex flex-col h-[640px] overflow-hidden">
          <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-sm">
                {shipment.customerName} — Conversation Management
              </div>
              <div className="text-xs text-slate-300">
                {activeConv
                  ? `Lang: ${activeConv.language} • Status: ${activeConv.status}`
                  : "No conversation started"}
              </div>
            </div>
            {activeConv ? (
              <div className="flex gap-2">
                <button
                  onClick={handleReminder}
                  className="px-3 py-1 bg-slate-700 hover:bg-slate-600 text-xs rounded-md cursor-pointer"
                >
                  Reminder ({activeConv.reminderCount}/1)
                </button>
                <button
                  onClick={handleToggleTakeover}
                  className={`px-3 py-1 text-xs rounded-md cursor-pointer font-medium ${
                    activeConv.humanTakeover
                      ? "bg-amber-400 text-slate-900"
                      : "bg-blue-600 hover:bg-blue-500 text-white"
                  }`}
                >
                  {activeConv.humanTakeover
                    ? "Return to Automated Mode"
                    : "Human Takeover"}
                </button>
              </div>
            ) : (
              <button
                onClick={handleStartChat}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                Start Customer Conversation
              </button>
            )}
          </div>

          {/* Chat Bubbles */}
          <div className="flex-1 p-4 overflow-y-auto bg-[#efeae2] space-y-3">
            {messages.length === 0 ? (
              <p className="text-center text-xs text-slate-500 mt-10">
                No messages yet. Click &quot;Start Customer Conversation&quot; to begin.
              </p>
            ) : (
              messages.map((m) => {
                const isCustomer = m.sender === "customer";
                return (
                  <div
                    key={m.id}
                    className={`flex ${
                      isCustomer ? "justify-start" : "justify-end"
                    }`}
                  >
                    <div
                      className={`max-w-[78%] rounded-lg px-3 py-2 text-sm shadow-sm ${
                        isCustomer
                          ? "bg-white text-slate-900"
                          : m.sender === "human_ops"
                          ? "bg-amber-100 text-slate-900"
                          : "bg-emerald-100 text-slate-900"
                      }`}
                    >
                      <div className="text-[10px] font-semibold uppercase text-slate-500 mb-0.5">
                        {m.sender}
                      </div>
                      <div>{m.text}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Operator Reply / Customer Simulator */}
          {activeConv && activeConv.status !== "opted_out" && (
            <form
              onSubmit={handleSend}
              className="p-3 bg-slate-100 border-t border-slate-200 flex gap-2"
            >
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  activeConv.humanTakeover
                    ? "Reply as human operator..."
                    : "Simulate customer message (English/Hindi/Hinglish/Tamil)..."
                }
                className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={sending}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg cursor-pointer"
              >
                {sending ? "Sending..." : "Send"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
