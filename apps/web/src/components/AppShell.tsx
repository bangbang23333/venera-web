import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import {
  IconBooks,
  IconClock,
  IconDownload,
  IconFolder,
  IconHome,
  IconPlug,
  IconSearch,
  IconSettings,
  IconWifiOff,
} from './icons';
import { useOnline, useSseStatus } from '../lib/stores';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '首页', icon: <IconHome size={20} />, end: true },
  { to: '/library', label: '书架', icon: <IconBooks size={20} /> },
  { to: '/local', label: '本地', icon: <IconFolder size={20} /> },
  { to: '/sources', label: '源', icon: <IconPlug size={20} /> },
  { to: '/downloads', label: '下载', icon: <IconDownload size={20} /> },
  { to: '/history', label: '历史', icon: <IconClock size={20} /> },
  { to: '/settings', label: '设置', icon: <IconSettings size={20} /> },
];

/** 应用外壳：桌面侧栏 + 移动底栏 + 顶栏。阅读器页面走全屏独立布局。 */
export function AppShell() {
  const location = useLocation();
  const online = useOnline();
  const sse = useSseStatus();
  const isReader = location.pathname.startsWith('/reader');

  if (isReader) {
    return (
      <div className="reader-root">
        <Outlet />
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">V</span>
          <span className="brand-text">Venera</span>
        </div>
        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `sidebar-link${isActive ? ' is-active' : ''}`}
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className={`sse-dot sse-${sse}`} />
          <span>
            {sse === 'online' ? '实时连接正常' : sse === 'connecting' ? '正在连接…' : '实时连接中断'}
          </span>
        </div>
      </aside>

      <div className="shell-main">
        <header className="topbar">
          <div className="topbar-brand">
            <span className="brand-mark">V</span>
            <span>Venera Web</span>
          </div>
          <div className="topbar-actions">
            <Link to="/search" className="icon-btn" aria-label="搜索">
              <IconSearch size={18} />
            </Link>
            <span className={`sse-dot sse-${sse}`} aria-hidden="true" />
          </div>
        </header>

        {!online ? (
          <div className="banner banner-warn">
            <IconWifiOff size={16} />
            <span>当前离线，仅能浏览已缓存内容。</span>
          </div>
        ) : null}

        <main className="page">
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `bottom-link${isActive ? ' is-active' : ''}`}
          >
            {item.icon}
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** 页面标题区（含返回按钮与右侧操作）。 */
export function PageHeader({
  title,
  subtitle,
  backTo,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  backTo?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div className="page-header-main">
        {backTo ? (
          <Link to={backTo} className="icon-btn" aria-label="返回">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </Link>
        ) : null}
        <div>
          <h1 className="page-title">{title}</h1>
          {subtitle ? <div className="page-subtitle">{subtitle}</div> : null}
        </div>
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </div>
  );
}

/** 区块标题（首页等）。 */
export function SectionHeader({ title, to, actionLabel = '查看全部' }: { title: string; to?: string; actionLabel?: string }) {
  return (
    <div className="section-head">
      <h2 className="section-title">{title}</h2>
      {to ? (
        <Link to={to} className="section-link">
          {actionLabel} ›
        </Link>
      ) : null}
    </div>
  );
}
