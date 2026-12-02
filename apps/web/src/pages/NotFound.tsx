import { Link, useLocation } from 'react-router-dom';
import { IconAlert, IconBack } from '../components/icons';

/** 404 页：给出回首页与当前路径提示。 */
export default function NotFound() {
  const location = useLocation();
  return (
    <div className="page-notfound">
      <div className="notfound-card">
        <div className="notfound-code">404</div>
        <div className="notfound-icon">
          <IconAlert size={28} />
        </div>
        <h1 className="notfound-title">页面不存在</h1>
        <p className="muted">路径 <code>{location.pathname}</code> 没有对应的页面。</p>
        <div className="notfound-actions">
          <Link to="/" className="btn btn-primary">
            <IconBack size={16} /> 返回首页
          </Link>
          <Link to="/library" className="btn btn-ghost">
            打开书架
          </Link>
        </div>
      </div>
    </div>
  );
}
