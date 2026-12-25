import { NavLink } from "react-router-dom";

export default function Layout({ children }) {
  const linkClass = ({ isActive }) =>
    `block px-4 py-2.5 rounded-lg text-sm font-medium transition ${
      isActive
        ? "bg-blue-600 text-white"
        : "text-slate-300 hover:bg-slate-800 hover:text-white"
    }`;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
      {/* Navy Sidebar */}
      <aside className="w-full md:w-64 bg-slate-900 text-white flex flex-col justify-between p-5 shrink-0">
        <div>
          <div className="mb-8">
            <h1 className="text-xl font-bold tracking-tight text-white">
              NDR Rescue AI
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Dellivery Operations Desk
            </p>
          </div>
          <nav className="space-y-1.5">
            <NavLink to="/" end className={linkClass}>
              Operations Dashboard
            </NavLink>
            <NavLink to="/shipments" className={linkClass}>
              Shipment Management
            </NavLink>
          </nav>
        </div>

        <div className="mt-8 pt-4 border-t border-slate-800 text-xs text-slate-400">
          Operator Mode • PII Masked
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-6 md:p-8">{children}</main>
    </div>
  );
}
