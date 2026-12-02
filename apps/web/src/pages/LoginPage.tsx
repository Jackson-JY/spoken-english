import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../components/Auth';
import { Brand } from '../components/Layouts';
import { Icon } from '../components/Icon';
import { InlineNotice, LoadingState } from '../components/Ui';

export function LoginPage() {
  const { user, isLoading, setUser } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const login = useMutation({
    mutationFn: () => api.auth.login(username.trim(), password),
    onSuccess: ({ user: loggedIn }) => {
      setUser(loggedIn);
      const from = (location.state as { from?: string } | null)?.from;
      const fallback = loggedIn.role === 'admin' ? '/admin' : '/';
      const validFrom = from && ((loggedIn.role === 'admin' && from.startsWith('/admin')) || (loggedIn.role === 'user' && !from.startsWith('/admin')));
      navigate(validFrom ? from : fallback, { replace: true });
    },
  });

  if (isLoading) return <LoadingState label="正在确认登录状态" />;
  if (user) return <Navigate to={user.role === 'admin' ? '/admin' : '/'} replace />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password || login.isPending) return;
    login.mutate();
  };

  return (
    <main className="login-page">
      <section className="login-intro">
        <Brand />
        <div className="login-copy"><span className="eyebrow">真实表达，从每天开口开始</span><h1>把能跟读，<br />变成能独立表达。</h1><p>一次一个问题，用真实语音获得发音、流利度与内容反馈，再通过间隔复习巩固。</p></div>
        <div className="login-features"><span><Icon name="mic" />语音闭环</span><span><Icon name="review" />间隔复习</span><span><Icon name="stats" />进步可见</span></div>
      </section>
      <section className="login-form-wrap" aria-labelledby="login-title">
        <form className="card login-card" onSubmit={submit}>
          <div><span className="eyebrow">欢迎回来</span><h2 id="login-title">登录你的训练账号</h2><p className="muted">管理员登录后进入管理工作台。</p></div>
          {login.isError && <InlineNotice tone="error">{login.error instanceof Error ? login.error.message : '登录失败，请重试。'}</InlineNotice>}
          <div className="field"><label htmlFor="username">用户名</label><input id="username" name="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="普通用户 demo，管理员 admin" required autoFocus /></div>
          <div className="field"><label htmlFor="password">密码</label><input id="password" name="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="请输入账号密码" required /></div>
          <button className="button button-primary button-block" type="submit" disabled={!username.trim() || !password || login.isPending}>{login.isPending ? '正在登录…' : '登录'}<Icon name="arrow" /></button>
          <p className="form-hint">本地演示账号提示：普通用户 <code>demo</code>，管理员 <code>admin</code>；密码以后端种子配置为准。系统不会自动提交。</p>
        </form>
      </section>
    </main>
  );
}
