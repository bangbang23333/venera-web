import { useEffect } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BASE, UNAUTHORIZED_EVENT } from './api/client';
import { qk, useSession, useSettings } from './api/queries';
import { startSse, stopSse, useSseEvent } from './api/sse';
import { AppShell } from './components/AppShell';
import { SourceUiHost, ToastHost } from './components/Toast';
import Login from './pages/Login';
import Home from './pages/Home';
import Library from './pages/Library';
import Local from './pages/Local';
import LocalDetail from './pages/LocalDetail';
import Sources from './pages/Sources';
import SourceDetail from './pages/SourceDetail';
import Search from './pages/Search';
import ComicDetail from './pages/ComicDetail';
import Reader from './pages/Reader';
import Downloads from './pages/Downloads';
import History from './pages/History';
import Settings from './pages/Settings';
import NotFound from './pages/NotFound';

/** react-router 的 basename：去掉 BASE 末尾斜杠（`/reader/` → `/reader`）。 */
export const ROUTER_BASENAME = BASE === '/' ? '/' : BASE.replace(/\/+$/, '') || '/';

/** 登录态守卫：未登录跳转 `/login?next=当前路径`。 */
function RequireAuth() {
  const session = useSession();
  const location = useLocation();

  if (session.isLoading) {
    return (
      <div className="app-splash">
        <div className="brand-mark brand-mark-lg">V</div>
        <span className="spinner" />
        <p className="muted">正在连接 Venera Web…</p>
      </div>
    );
  }

  if (!session.data?.authenticated) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return <Outlet />;
}

/** 全局副作用：401 跳登录、主题、SSE 分发。 */
function AppBridges() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const session = useSession();
  const settings = useSettings({ enabled: !!session.data?.authenticated });

  // 401 → 登录页（带 next 回跳）
  useEffect(() => {
    const onUnauthorized = () => {
      if (location.pathname.startsWith('/login')) return;
      const next = `${location.pathname}${location.search}`;
      navigate(`/login?next=${encodeURIComponent(next)}`, { replace: true });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [navigate, location.pathname, location.search]);

  // 主题 / 强调色
  useEffect(() => {
    const theme = settings.data?.appearance.theme ?? 'system';
    const accent = settings.data?.appearance.accent ?? 'violet';
    const root = document.documentElement;
    root.dataset.accent = accent;

    const apply = () => {
      const resolved =
        theme === 'system'
          ? window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : theme;
      root.dataset.theme = resolved;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', resolved === 'light' ? '#f4f5f9' : '#0b0c10');
    };

    apply();
    if (theme !== 'system') return;
    const mql = window.matchMedia('(prefers-color-scheme: light)');
    mql.addEventListener('change', apply);
    return () => mql.removeEventListener('change', apply);
  }, [settings.data?.appearance.theme, settings.data?.appearance.accent]);

  // SSE 生命周期
  const authenticated = !!session.data?.authenticated;
  useEffect(() => {
    if (!authenticated) {
      stopSse();
      return;
    }
    startSse();
    return () => stopSse();
  }, [authenticated]);

  useSseEvent('library.changed', () => {
    void qc.invalidateQueries({ queryKey: ['library'] });
    void qc.invalidateQueries({ queryKey: ['history'] });
    void qc.invalidateQueries({ queryKey: ['comic'] });
    void qc.invalidateQueries({ queryKey: ['local'] });
    void qc.invalidateQueries({ queryKey: qk.categories });
  });

  useSseEvent('download.finished', () => {
    void qc.invalidateQueries({ queryKey: qk.downloads });
  });

  useSseEvent('download.chapter', () => {
    void qc.invalidateQueries({ queryKey: ['downloads'] });
  });

  return null;
}

export default function App() {
  return (
    <BrowserRouter basename={ROUTER_BASENAME}>
      <AppBridges />
      <ToastHost />
      <SourceUiHost />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route index element={<Home />} />
            <Route path="library" element={<Library />} />
            <Route path="local" element={<Local />} />
            <Route path="local/:id" element={<LocalDetail />} />
            <Route path="sources" element={<Sources />} />
            <Route path="sources/:key" element={<SourceDetail />} />
            <Route path="search" element={<Search />} />
            <Route path="comic" element={<ComicDetail />} />
            <Route path="reader" element={<Reader />} />
            <Route path="downloads" element={<Downloads />} />
            <Route path="history" element={<History />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
