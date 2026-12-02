import { Link } from 'react-router-dom';
import { useAuth } from '../components/Auth';

export function NotFoundPage() {
  const { user } = useAuth();
  return <main className="state-panel not-found"><span className="eyebrow">404</span><h1>没有找到这个页面</h1><p>地址可能已变更，或你没有访问权限。</p><Link className="button button-primary" to={user?.role === 'admin' ? '/admin' : '/'}>返回首页</Link></main>;
}
