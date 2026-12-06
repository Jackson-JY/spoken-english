import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../components/Auth';
import { Icon } from '../components/Icon';
import { Badge, InlineNotice, PageHeader } from '../components/Ui';
import { api, ApiError } from '../lib/api';
import { displayName } from '../lib/format';

export function SettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  if (!user) return null;

  const validate = (): string | null => {
    if (!current) return '请输入当前密码。';
    if (next.length < 8) return '新密码至少需要 8 个字符。';
    if (next === current) return '新密码不能与当前密码相同。';
    if (next !== confirm) return '两次输入的新密码不一致。';
    return null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const message = validate();
    if (message) { setFormError(message); setSuccess(false); return; }
    setPending(true); setFormError(null); setSuccess(false);
    try {
      await api.auth.changePassword(current, next);
      setSuccess(true);
      setCurrent(''); setNext(''); setConfirm('');
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'INVALID_CREDENTIALS') {
        setFormError('当前密码不正确，请重试。');
      } else {
        setFormError(cause instanceof Error ? cause.message : '修改失败，请稍后重试。');
      }
    } finally { setPending(false); }
  };

  const signOut = async () => {
    setLogoutPending(true); setLogoutError(null);
    try { await logout(); navigate('/login', { replace: true }); }
    catch (cause) { setLogoutError(cause instanceof Error ? cause.message : '退出失败，请重试。'); }
    finally { setLogoutPending(false); }
  };

  return (
    <div className="page narrow-page">
      <PageHeader title="个人设置" description="账号与训练偏好" />
      <section className="card">
        <div className="profile-summary">
          <span className="avatar">{displayName(user).slice(0, 1).toUpperCase()}</span>
          <div><h2>{displayName(user)}</h2><p>{user.username}</p></div>
          <Badge tone="success">普通用户</Badge>
        </div>
      </section>

      <section className="card">
        <h2>修改密码</h2>
        <p className="form-hint">修改成功后，其他设备上的登录会自动失效。</p>
        {success && <InlineNotice tone="success">密码修改成功。</InlineNotice>}
        {formError && <InlineNotice tone="error">{formError}</InlineNotice>}
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="current-password">当前密码</label>
            <input id="current-password" name="current-password" type="password" autoComplete="current-password"
              value={current} onChange={(event) => setCurrent(event.target.value)} disabled={pending} />
          </div>
          <div className="field">
            <label htmlFor="new-password">新密码</label>
            <input id="new-password" name="new-password" type="password" autoComplete="new-password"
              value={next} onChange={(event) => setNext(event.target.value)} disabled={pending} />
          </div>
          <div className="field">
            <label htmlFor="confirm-password">确认新密码</label>
            <input id="confirm-password" name="confirm-password" type="password" autoComplete="new-password"
              value={confirm} onChange={(event) => setConfirm(event.target.value)} disabled={pending} />
          </div>
          <button className="button button-block" type="submit" disabled={pending}>
            {pending ? '正在提交…' : '修改密码'}
          </button>
        </form>
      </section>

      <section className="card settings-info">
        <h2>录音与隐私</h2>
        <p>录音只在你主动提交后上传。音频回听地址由服务端提供，PWA 不缓存 API 响应或音频。</p>
        <p>文字作答是明确降级路径，不会伪装为语音评分。</p>
      </section>

      {logoutError && <InlineNotice tone="error">{logoutError}</InlineNotice>}
      <button className="button button-block danger-button" type="button" onClick={signOut} disabled={logoutPending}>
        <Icon name="logout" />{logoutPending ? '正在退出…' : '退出登录'}
      </button>
    </div>
  );
}
