import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";

const STATUS_BADGES = {
  open: "bg-amber-100 text-amber-800",
  resolved: "bg-blue-100 text-blue-800",
  rto: "bg-rose-100 text-rose-800",
  opted_out: "bg-slate-200 text-slate-700",
  escalated: "bg-purple-100 text-purple-800",
};

export default function Shipments() {
  const navigate = useNavigate();
  const [shipments, setShipments] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [filters, setFilters] = useState({
    search: "",
    status: "",
    reasonCode: "",
    language: "",
  });

  async function loadShipments(targetPage = page) {
    setLoading(true);
    setError("");
    try {
      const res = await api.get("/ops/shipments", {
        params: { ...filters, page: targetPage, limit: 15 },
      });
      setShipments(res.data.shipments || []);
      setPage(res.data.page || 1);
      setTotalPages(res.data.totalPages || 1);
      setTotal(res.data.total || 0);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load shipments.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadShipments(1);
  }, [filters.status, filters.reasonCode, filters.language]);

  async function handleStartChat(e, shipmentId) {
    e.stopPropagation();
    try {
      await api.post(`/ops/shipments/${shipmentId}/start-chat`);
      navigate(`/shipments/${shipmentId}`);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to start conversation.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">
          Shipment Management
        </h2>
        <p className="text-sm text-slate-500">
          Search, filter, and manage failed delivery shipments ({total} total)
        </p>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-xl text-sm">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <section className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap gap-3 items-center">
        <input
          type="text"
          placeholder="Search by AWB, customer, brand..."
          value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && loadShipments(1)}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-52"
        />
        <select
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="open">Open</option>
          <option value="resolved">Resolved (Action Scheduled)</option>
          <option value="rto">RTO</option>
          <option value="escalated">Escalated</option>
          <option value="opted_out">Opted Out</option>
        </select>
        <select
          value={filters.reasonCode}
          onChange={(e) =>
            setFilters({ ...filters, reasonCode: e.target.value })
          }
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
        >
          <option value="">All Failure Reasons</option>
          <option value="CUSTOMER_NOT_REACHABLE">Customer Not Reachable</option>
          <option value="ADDRESS_ISSUE">Address Issue</option>
          <option value="COD_NOT_READY">COD Not Ready</option>
          <option value="CUSTOMER_REFUSED">Customer Refused</option>
          <option value="FUTURE_DELIVERY_REQUESTED">Future Delivery</option>
        </select>
        <select
          value={filters.language}
          onChange={(e) => setFilters({ ...filters, language: e.target.value })}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
        >
          <option value="">All Languages</option>
          <option value="en">English</option>
          <option value="hi">Hindi</option>
          <option value="hinglish">Hinglish</option>
          <option value="ta">Tamil</option>
        </select>
        <button
          onClick={() => loadShipments(1)}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg cursor-pointer"
        >
          Search
        </button>
      </section>

      {/* Shipments Table */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        {loading ? (
          <p className="p-8 text-sm text-slate-500">Loading shipments...</p>
        ) : shipments.length === 0 ? (
          <p className="p-8 text-sm text-slate-500">
            No shipments match your filters.
          </p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">AWB</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Brand &amp; COD</th>
                <th className="px-4 py-3">Failure Reason</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Conversation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {shipments.map((s) => (
                <tr
                  key={s.id}
                  onClick={() => navigate(`/shipments/${s.id}`)}
                  className="hover:bg-slate-50 cursor-pointer"
                >
                  <td className="px-4 py-3 font-mono font-medium text-blue-700">
                    {s.awb}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{s.customerName}</div>
                    <div className="text-xs text-slate-400">
                      {s.customerPhone} • {s.city} ({s.pincode})
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div>{s.brand}</div>
                    <div className="text-xs text-slate-400">
                      ₹{s.codAmount} ({s.paymentMode})
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">{s.reasonCode}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                        STATUS_BADGES[s.status] || "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {s.conversations?.length > 0 ? (
                      <span className="text-blue-600 font-medium text-xs">
                        Manage Chat →
                      </span>
                    ) : (
                      <button
                        onClick={(e) => handleStartChat(e, s.id)}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg cursor-pointer"
                      >
                        Start Conversation
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => loadShipments(page - 1)}
              className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => loadShipments(page + 1)}
              className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
