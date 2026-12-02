import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../components/Auth';
import { Icon } from '../components/Icon';
import { Badge, InlineNotice, PageHeader } from '../components/Ui';
import { displayName } from '../lib/format';

export function SettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const signOut = async () => {
    setPending(true); setError(null);
    try { await logout(); navigate('/login', { replace: true }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '退出失败，请重试。'); }
    finally { setPending(false); }
  };
  if (!user) return null;
  return <div className="page narrow-page"><PageHeader title="个人设置" description="账号与训练偏好" /><section className="card"><div className="profile-summary"><span className="avatar">{displayName(user).slice(0, 1).toUpperCase()}</span><div><h2>{displayName(user)}</h2><p>{user.username}</p></div><Badge tone="success">普通用户</Badge></div></section>{error && <InlineNotice tone="error">{error}</InlineNotice>}<section className="card settings-info"><h2>录音与隐私</h2><p>录音只在你主动提交后上传。音频回听地址由服务端提供，PWA 不缓存 API 响应或音频。</p><p>文字作答是明确降级路径，不会伪装为语音评分。</p></section><button className="button button-block danger-button" type="button" onClick={signOut} disabled={pending}><Icon name="logout" />{pending ? '正在退出…' : '退出登录'}</button></div>;
}
