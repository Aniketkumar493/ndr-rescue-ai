import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import api from "../services/api";

const COLORS = ["#2563eb", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#64748b"];

export default function Dashboard() {
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);

  async function loadMetrics() {
    setError("");
    try {
      const res = await api.get("/ops/metrics");
      setMetrics(res.data);
    } catch (err) {
      setError(
        err.response?.data?.error ||
          "Unable to load dashboard metrics. Check database connection."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMetrics();
  }, []);

  async function handleSync() {
    setSyncing(true);
    setError("");
    try {
      await api.post("/ops/shipments/sync");
      await loadMetrics();
    } catch (err) {
      setError(err.response?.data?.error || "Failed to sync NDRs from TMS.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            Operations Dashboard
          </h2>
          <p className="text-sm text-slate-500">
            Live NDR recovery performance and TMS write-back analytics
          </p>
        </div>
        <button
          onClick={handleSync}
          disabled={syncing}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg cursor-pointer"
        >
          {syncing ? "Syncing TMS..." : "Sync Open NDRs"}
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-xl text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white p-8 rounded-xl border border-slate-200 text-sm text-slate-500">
          Loading operations metrics...
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <KpiCard label="Total NDR Events" value={metrics?.totalShipments ?? 0} />
            <KpiCard label="Contacted Customers" value={metrics?.contacted ?? 0} />
            <KpiCard
              label="Resolved Cases"
              value={metrics?.resolved ?? 0}
              accent="text-blue-600"
            />
            <KpiCard
              label="Rescued Percentage"
              value={`${metrics?.rescuedPercent ?? 0}%`}
              sub="Resolved / Contacted"
              accent="text-emerald-600"
            />
            <KpiCard
              label="Avg Resolution Time"
              value={`${metrics?.avgTimeToResolveMinutes ?? 0}m`}
              sub={`Median: ${metrics?.medianTimeToResolveMinutes ?? 0}m • AI ₹${metrics?.avgAiCostInr ?? 0}`}
            />
          </section>

          <div className="bg-blue-50 border border-blue-200 text-blue-900 px-4 py-2.5 rounded-xl text-xs">
            <strong>Metric Definition:</strong> Rescued percentage measures
            contacted NDRs with a verified TMS recovery action (scheduled
            reattempt, address update, or prepaid conversion). Scheduled
            reattempts are tracked separately from confirmed final deliveries.
          </div>

          {/* Charts */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white p-5 rounded-xl border border-slate-200">
              <h3 className="text-sm font-semibold text-slate-800 mb-4">
                NDR Reason Distribution
              </h3>
              {metrics?.byReason?.length ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={metrics.byReason}>
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#2563eb" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-400 py-12 text-center">
                  No NDR reason data yet.
                </p>
              )}
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200">
              <h3 className="text-sm font-semibold text-slate-800 mb-4">
                Outcome Analytics
              </h3>
              {metrics?.byOutcome?.length ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={metrics.byOutcome}
                        dataKey="count"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        outerRadius={80}
                        label
                      >
                        {metrics.byOutcome.map((_, idx) => (
                          <Cell
                            key={idx}
                            fill={COLORS[idx % COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-slate-400 py-12 text-center">
                  No outcome data yet.
                </p>
              )}
            </div>
          </section>

          {/* Recent Activity */}
          <section className="bg-white p-5 rounded-xl border border-slate-200">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-sm font-semibold text-slate-800">
                Recent Activity
              </h3>
              <Link
                to="/shipments"
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                View all shipments →
              </Link>
            </div>
            {metrics?.recentActivity?.length ? (
              <div className="divide-y divide-slate-100 text-sm">
                {metrics.recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="py-2.5 flex flex-wrap justify-between gap-2"
                  >
                    <div>
                      <span className="font-mono text-xs bg-slate-100 px-2 py-0.5 rounded mr-2">
                        {item.awb || "N/A"}
                      </span>
                      <span className="font-medium text-slate-800">
                        {item.eventType}
                      </span>{" "}
                      <span className="text-slate-500">— {item.description}</span>
                    </div>
                    <span className="text-xs text-slate-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-400">
                No recent activity recorded yet.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value, sub, accent = "text-slate-900" }) {
  return (
    <div className="bg-white p-4 rounded-xl border border-slate-200">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`text-2xl font-bold mt-1 ${accent}`}>{value}</div>
      {sub && <div className="text-xs text-slate-400 mt-1">{sub}</div>}
    </div>
  );
}
