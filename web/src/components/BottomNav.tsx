import { NavLink } from 'react-router-dom';

// 画面設計 2章：下部ナビ（ホーム／経路／お昼／履歴／設定）。S0 と S8 は出さない
const ITEMS = [
  { to: '/', label: 'ホーム', icon: '🏠', end: true },
  { to: '/route', label: '経路', icon: '🚃', end: false },
  { to: '/lunch', label: 'お昼', icon: '🍙', end: false },
  { to: '/history', label: '履歴', icon: '🕘', end: false },
  { to: '/settings', label: '設定', icon: '⚙️', end: true },
];

export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="メインナビゲーション">
      {ITEMS.map((it) => (
        <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
          <span className="nav-icon" aria-hidden>{it.icon}</span>
          <span className="nav-label">{it.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
