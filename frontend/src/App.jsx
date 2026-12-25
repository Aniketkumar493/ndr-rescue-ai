import { BrowserRouter, Routes, Route } from "react-router-dom";
import Layout from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import Shipments from "./pages/Shipments";
import ShipmentDetail from "./pages/ShipmentDetail";
import CustomerChat from "./pages/CustomerChat";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Operator Console Routes (with Navy Sidebar) */}
        <Route
          path="/"
          element={
            <Layout>
              <Dashboard />
            </Layout>
          }
        />
        <Route
          path="/shipments"
          element={
            <Layout>
              <Shipments />
            </Layout>
          }
        />
        <Route
          path="/shipments/:id"
          element={
            <Layout>
              <ShipmentDetail />
            </Layout>
          }
        />

        {/* Customer-Facing WhatsApp Chat Route (isolated, no operator controls) */}
        <Route path="/chat/:conversationId" element={<CustomerChat />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
