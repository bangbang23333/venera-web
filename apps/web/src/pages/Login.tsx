import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError, BASE } from '../api/client';
import { useLogin, useSession } from '../api/queries';
import { useDocumentTitle } from '../lib/hooks';
import { errorInfo } from '../lib/errors';
import { IconLock, IconSparkle } from '../components/icons';

/** 把 ?next= 归一化成本应用内的路由路径。 */
export function resolveNext(search: string): string {
  const raw = new URLSearchParams(search).get('next');
  if (!raw) return '/';
  let next = raw;
  if (/^https?:\/\//i.test(next)) {
    try {
      const u = new URL(next);
      next = `${u.pathname}${u.search}`;
    } catch {
      return '/';
    }
  }
  const basePrefix = BASE.replace(/\/+$/, '');
  if (basePrefix && basePrefix !== '' && next.startsWith(basePrefix)) {
    next = next.slice(basePrefix.length) || '/';
  }
  if (!next.startsWith('/')) next = `/${next}`;
  if (next.startsWith('/login')) return '/';
  return next;
}

export default function Login() {
  useDocumentTitle('登录');
  const navigate = useNavigate();
  const location = useLocation();
  const next = useMemo(() => resolveNext(location.search), [location.search]);

  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const session = useSession();
  const login = useLogin();

  useEffect(() => {
    if (session.data?.authenticated) {
      navigate(next, { replace: true });
    }
  }, [session.data?.authenticated, next, navigate]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || cooldown > 0 || login.isPending) return;
    setError(null);
    login.mutate(
      { password, remember },
      {
        onSuccess: () => navigate(next, { replace: true }),
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
            const details = err.details as { retryAfter?: number } | undefined;
            const retry = typeof details?.retryAfter === 'number' ? details.retryAfter : 60;
            setCooldown(Math.max(1, Math.round(retry)));
            setError(`尝试次数过多，请 ${Math.max(1, Math.round(retry))} 秒后再试。`);
            return;
          }
          const info = errorInfo(err);
          setError(info.detail ? `${info.title}：${info.detail}` : info.title);
        },
      },
    );
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <span className="brand-mark brand-mark-lg">V</span>
          <div>
            <h1 className="login-title">Venera Web</h1>
            <p className="login-subtitle">自托管漫画阅读器</p>
          </div>
        </div>

        <form className="login-form" onSubmit={submit}>
          <label className="field">
            <span className="field-label">
              <IconLock size={15} />
              访问密码
            </span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              disabled={cooldown > 0}
              placeholder="请输入访问密码"
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          <label className="checkbox-row">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>在此设备上保持登录（30 天）</span>
          </label>

          {error ? <div className="field-error">{error}</div> : null}

          <button className="btn btn-primary btn-block" type="submit" disabled={!password || cooldown > 0 || login.isPending}>
            {cooldown > 0 ? `${cooldown} 秒后可重试` : login.isPending ? '登录中…' : '登录'}
          </button>
        </form>

        <div className="login-foot">
          <IconSparkle size={14} />
          <span>密码由服务端环境变量配置，忘记密码请修改 <code>AUTH_PASSWORD_HASH</code>。</span>
        </div>
      </div>
    </div>
  );
}
