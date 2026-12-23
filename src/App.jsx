// Top-level component: sets up routing and the auth guard.
import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import Sidebar from './components/Sidebar.jsx';
import Navbar from './components/Navbar.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import CameraGrid from './pages/CameraGrid.jsx';
import SingleCamera from './pages/SingleCamera.jsx';
import Settings from './pages/Settings.jsx';

// Rice Mill Pages
import PurchaseFirst from './pages/PurchaseFirst.jsx';
import PurchaseSecond from './pages/PurchaseSecond.jsx';
import PurchaseDuplicate from './pages/PurchaseDuplicate.jsx';
import SalesFirst from './pages/SalesFirst.jsx';
import SalesSecond from './pages/SalesSecond.jsx';
import SalesDuplicate from './pages/SalesDuplicate.jsx';
import OthersWeighment from './pages/OthersWeighment.jsx';
import OthersSecond from './pages/OthersSecond.jsx';
import OthersDuplicate from './pages/OthersDuplicate.jsx';
import ProductionFirst from './pages/ProductionFirst.jsx';
import ProductionSecond from './pages/ProductionSecond.jsx';
import ProductionDuplicate from './pages/ProductionDuplicate.jsx';
import PurchaseReport from './pages/PurchaseReport.jsx';
import SalesReport from './pages/SalesReport.jsx';
import OthersReport from './pages/OthersReport.jsx';
import ProductionReport from './pages/ProductionReport.jsx';

import { ScaleProvider } from './context/ScaleContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import WeighbridgeGuard from './components/WeighbridgeGuard.jsx';

// Operators are sent back to the dashboard if they open an admin-only page.
function AdminOnly({ children }) {
  const { user } = useAuth();
  return user?.role === 'admin' ? children : <Navigate to="/" replace />;
}

// Wraps protected pages in the app shell (sidebar + navbar) and redirects to
// /login when there is no token.
function Protected({ children }) {
  const { token } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const handleRefresh = () => {
      setRefreshKey(prev => prev + 1);
    };
    // 'page-refresh' is fired by the Navbar refresh button; 'app-refresh-data' by other code.
    window.addEventListener('app-refresh-data', handleRefresh);
    window.addEventListener('page-refresh', handleRefresh);
    return () => {
      window.removeEventListener('app-refresh-data', handleRefresh);
      window.removeEventListener('page-refresh', handleRefresh);
    };
  }, []);

  if (!token) return <Navigate to="/login" replace />;
  return (
    <div className="app-layout">
      <Sidebar />
      <div className="main-content">
        <Navbar />
        <main className="content-area" key={refreshKey}>
          {children}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ScaleProvider>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<Protected><Dashboard /></Protected>} />

            {/* Purchase Routes */}
            <Route path="/purchase/first" element={<Protected><WeighbridgeGuard><PurchaseFirst /></WeighbridgeGuard></Protected>} />
            <Route path="/purchase/second" element={<Protected><WeighbridgeGuard><PurchaseSecond /></WeighbridgeGuard></Protected>} />
            <Route path="/purchase/duplicate" element={<Protected><PurchaseDuplicate /></Protected>} />

            {/* Sales Routes */}
            <Route path="/sales/first" element={<Protected><WeighbridgeGuard><SalesFirst /></WeighbridgeGuard></Protected>} />
            <Route path="/sales/second" element={<Protected><WeighbridgeGuard><SalesSecond /></WeighbridgeGuard></Protected>} />
            <Route path="/sales/duplicate" element={<Protected><SalesDuplicate /></Protected>} />

            {/* Others Routes */}
            <Route path="/others/first" element={<Protected><WeighbridgeGuard><OthersWeighment /></WeighbridgeGuard></Protected>} />
            <Route path="/others/second" element={<Protected><WeighbridgeGuard><OthersSecond /></WeighbridgeGuard></Protected>} />
            <Route path="/others/weighment" element={<Protected><WeighbridgeGuard><OthersWeighment /></WeighbridgeGuard></Protected>} />
            <Route path="/others/duplicate" element={<Protected><OthersDuplicate /></Protected>} />

            {/* Production Routes */}
            <Route path="/production/first" element={<Protected><WeighbridgeGuard><ProductionFirst /></WeighbridgeGuard></Protected>} />
            <Route path="/production/second" element={<Protected><WeighbridgeGuard><ProductionSecond /></WeighbridgeGuard></Protected>} />
            <Route path="/production/duplicate" element={<Protected><ProductionDuplicate /></Protected>} />

            {/* Reports */}
            <Route path="/reports" element={<Navigate to="/reports/purchase" replace />} />
            <Route path="/reports/purchase" element={<Protected><PurchaseReport /></Protected>} />
            <Route path="/reports/sales" element={<Protected><SalesReport /></Protected>} />
            <Route path="/reports/others" element={<Protected><OthersReport /></Protected>} />
            <Route path="/reports/production" element={<Protected><ProductionReport /></Protected>} />

            {/* Grid & Settings */}
            <Route path="/grid" element={<Protected><CameraGrid /></Protected>} />
            <Route path="/camera/:id" element={<Protected><SingleCamera /></Protected>} />
            <Route path="/manage" element={<Navigate to="/settings" replace />} />
            <Route path="/settings" element={<Protected><AdminOnly><Settings /></AdminOnly></Protected>} />

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </ScaleProvider>
  );
}
