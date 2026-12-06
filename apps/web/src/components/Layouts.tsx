import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from './Auth';
import { Icon, type IconName } from './Icon';
import { displayName } from '../lib/format';

const userNav: Array<{ to: string; label: string; icon: IconName; end?: boolean }> = [
  { to: '/', label: '今日', icon: 'home', end: true },
  { to: '/reports/daily', label: '报告', icon: 'text' },
  { to: '/review', label: '复习', icon: 'review' },
  { to: '/handbook', label: '手册', icon: 'book' },
  { to: '/stats', label: '统计', icon: 'stats' },
];

const adminNav: Array<{ to: string; label: string; icon: IconName; end?: boolean }> = [
  { to: '/admin', label: '总览', icon: 'home', end: true },
  { to: '/admin/users', label: '用户管理', icon: 'users' },
  { to: '/admin/jobs', label: '任务状态', icon: 'jobs' },
  { to: '/admin/usage', label: '额度设置', icon: 'settings' },
  { to: '/admin/templates', label: '反馈模板', icon: 'template' },
  { to: '/admin/audits', label: '审计日志', icon: 'audit' },
];

export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className="brand"><span className="brand-mark"><Icon name="mic" size={21} /></span>{!compact && <span>口语训练</span>}</div>;
}

export function UserLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  const signOut = async () => {
    setLoggingOut(true);
    try { await logout(); navigate('/login', { replace: true }); } finally { setLoggingOut(false); }
  };
  return (
    <div className="user-shell">
      <header className="user-topbar">
        <Brand />
        <div className="topbar-actions">
          <NavLink to="/chunks" className="text-link"><Icon name="book" size={18} />核心语块</NavLink>
          <NavLink to="/errors" className="text-link"><Icon name="errors" size={18} />错误库</NavLink>
          <NavLink to="/settings" className="profile-link" aria-label="个人设置"><Icon name="user" size={18} /><span>{user ? displayName(user) : ''}</span></NavLink>
          <button className="icon-button desktop-logout" type="button" onClick={signOut} disabled={loggingOut} aria-label="退出登录"><Icon name="logout" /></button>
        </div>
      </header>
      <main className="user-main"><Outlet /></main>
      <nav className="bottom-nav" aria-label="主要导航">
        {userNav.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}><Icon name={item.icon} /><span>{item.label}</span></NavLink>)}
      </nav>
    </div>
  );
}

export function AdminLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const signOut = async () => { await logout(); navigate('/login', { replace: true }); };
  return (
    <div className="admin-shell">
      <button className={`admin-scrim ${menuOpen ? 'show' : ''}`} aria-label="关闭导航" onClick={() => setMenuOpen(false)} />
      <aside className={`admin-sidebar ${menuOpen ? 'open' : ''}`}>
        <Brand />
        <nav className="admin-nav" aria-label="管理导航">
          {adminNav.map((item) => <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMenuOpen(false)} className={({ isActive }) => isActive ? 'admin-nav-item active' : 'admin-nav-item'}><Icon name={item.icon} /><span>{item.label}</span></NavLink>)}
        </nav>
        <div className="admin-account"><span className="avatar">管</span><div><strong>{user ? displayName(user) : '管理员'}</strong><span>{user?.username}</span></div></div>
      </aside>
      <div className="admin-content-wrap">
        <header className="admin-topbar"><button className="icon-button admin-menu" onClick={() => setMenuOpen((open) => !open)} aria-label="打开管理导航" aria-expanded={menuOpen}><Icon name={menuOpen ? 'close' : 'menu'} /></button><div><strong>管理工作台</strong><span>管理员操作将记录审计日志</span></div><button className="button button-small" type="button" onClick={signOut}><Icon name="logout" size={17} />退出</button></header>
        <main className="admin-main"><Outlet /></main>
      </div>
    </div>
  );
}
