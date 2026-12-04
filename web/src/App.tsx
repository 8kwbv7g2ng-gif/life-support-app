import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { Toasts } from './components/Toasts';
import { LunchScheduler } from './screens/lunchStatus';
import { useApp } from './state/AppState';
import { S0Onboarding } from './screens/S0Onboarding';
import { S1Home } from './screens/S1Home';
import { S2RouteSearch } from './screens/S2RouteSearch';
import { S3RouteDetail } from './screens/S3RouteDetail';
import { S4Trip } from './screens/S4Trip';
import { S5Lunch } from './screens/S5Lunch';
import { S6History } from './screens/S6History';
import { S7Settings } from './screens/S7Settings';
import { S8Templates } from './screens/S8Templates';
import { S10Savings } from './screens/S10Savings';
import { S11Room } from './screens/S11Room';
import { S12Zukan } from './screens/S12Zukan';
import { PetEventOverlay } from './components/PetEventOverlay';

const NO_NAV = ['/onboarding', '/settings/templates'];

export function App() {
  const { state } = useApp();
  const loc = useLocation();
  const showNav = !NO_NAV.includes(loc.pathname);

  // 必須設定が済むまでは毎回 S0 を出す（画面設計 1章）
  if (!state.onboarded && loc.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />;
  }

  return (
    <div className={showNav ? 'app with-nav' : 'app'}>
      <main className="screen">
        <Routes>
          <Route path="/onboarding" element={<S0Onboarding />} />
          <Route path="/" element={<S1Home />} />
          <Route path="/route" element={<S2RouteSearch />} />
          <Route path="/route/:routeId" element={<S3RouteDetail />} />
          <Route path="/trip/:tripId" element={<S4Trip />} />
          <Route path="/lunch" element={<S5Lunch />} />
          <Route path="/history" element={<S6History />} />
          <Route path="/settings" element={<S7Settings />} />
          <Route path="/settings/templates" element={<S8Templates />} />
          <Route path="/savings" element={<S10Savings />} />
          <Route path="/savings/room" element={<S11Room />} />
          <Route path="/savings/zukan" element={<S12Zukan />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <LunchScheduler />
      <Toasts />
      <PetEventOverlay />
      {showNav && <BottomNav />}
    </div>
  );
}
