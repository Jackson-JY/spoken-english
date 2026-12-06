import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import type { AdminUser } from '../../lib/types';
import { displayName, formatDate, formatNumber } from '../../lib/format';
import { normalizeUsers } from './utils';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader } from '../../components/Ui';

export function AdminUsersPage() {
  const usersQuery = useQuery({ queryKey: ['admin', 'users'], queryFn: api.admin.users });
  const [createOpen, setCreateOpen] = useState(false);
  if (usersQuery.isLoading) return <LoadingState label="正在加载用户" />;
  if (usersQuery.isError || !usersQuery.data) return <ErrorState error={usersQuery.error} retry={() => void usersQuery.refetch()} />;
  const users = normalizeUsers(usersQuery.data);
  return <div>
    <PageHeader eyebrow="USER MANAGEMENT" title="用户管理" description="新增账号、编辑状态与个人月度送评额度，或为任意用户重置登录密码。默认不展示用户音频和转写正文。" action={<button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}>新增用户</button>} />
    {users.length === 0 ? <EmptyState title="没有用户记录" description="后端尚未返回用户。" /> : <section className="card table-card"><div className="table-scroll"><table><caption className="sr-only">用户状态与额度列表</caption><thead><tr><th scope="col">用户</th><th scope="col">角色</th><th scope="col">状态</th><th scope="col">本月已用</th><th scope="col">个人月额度（分钟）</th><th scope="col">最近活跃</th><th scope="col">操作</th></tr></thead><tbody>{users.map((user) => <UserRow key={user.id} user={user} />)}</tbody></table></div></section>}
    {createOpen && <CreateUserDialog onClose={() => setCreateOpen(false)} />}
  </div>;
}

function UserRow({ user }: { user: AdminUser }) {
  const [status, setStatus] = useState(user.status ?? 'active');
  const [cap, setCap] = useState(String(user.monthlyCapMinutes ?? ''));
  const [resetOpen, setResetOpen] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  useEffect(() => { setStatus(user.status ?? 'active'); setCap(String(user.monthlyCapMinutes ?? '')); }, [user]);
  const update = useMutation({
    mutationFn: () => api.admin.updateUser(user.id, { status, ...(cap.trim() ? { monthlyCapMinutes: Number(cap) } : {}) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }); void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] }); },
  });
  const capNumber = Number(cap);
  const invalid = Boolean(cap.trim()) && (!Number.isFinite(capNumber) || capNumber < 0);
  const knownStatus = status === 'active' || status === 'disabled';
  return <>
    <tr><td><div className="table-user"><span className="avatar">{displayName(user).slice(0, 1).toUpperCase()}</span><div><strong>{displayName(user)}</strong><code>{user.username}</code></div></div></td><td><Badge>{user.role === 'admin' ? '管理员' : '用户'}</Badge></td><td><label className="sr-only" htmlFor={`status-${user.id}`}>{displayName(user)} 的状态</label><select id={`status-${user.id}`} className="compact-select" value={status} onChange={(event) => setStatus(event.target.value)} disabled={update.isPending}>{!knownStatus && <option value={status}>{status}</option>}<option value="active">正常</option><option value="disabled">停用</option></select></td><td>{formatNumber(user.usedMinutes)} 分钟</td><td><label className="sr-only" htmlFor={`cap-${user.id}`}>{displayName(user)} 的个人月额度</label><input id={`cap-${user.id}`} className="compact-input" type="number" min="0" step="1" value={cap} onChange={(event) => setCap(event.target.value)} aria-invalid={invalid} /></td><td>{formatDate(user.lastActiveAt, true)}</td><td>{update.isSuccess && <span className="save-label">已保存</span>}{update.isError && <span className="error-label">{update.error instanceof Error ? update.error.message : '保存失败'}</span>}<div className="table-actions"><button className="button button-small" type="button" disabled={invalid || update.isPending} onClick={() => update.mutate()}>{update.isPending ? '保存中…' : '保存'}</button><button className="button button-small" type="button" onClick={() => { setResetDone(false); setResetOpen(true); }}>重置密码</button></div>{resetDone && <span className="save-label">密码已重置</span>}</td></tr>
    {resetOpen && <PasswordResetDialog user={user} onClose={() => setResetOpen(false)} onSuccess={() => { setResetOpen(false); setResetDone(true); }} />}
  </>;
}

function PasswordResetDialog({ user, onClose, onSuccess }: { user: AdminUser; onClose: () => void; onSuccess: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const reset = useMutation({
    mutationFn: () => api.admin.resetUserPassword(user.id, password),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      onSuccess();
    },
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && password !== confirm;
  const canSubmit = password.length >= 8 && password === confirm && !reset.isPending;
  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby={`reset-title-${user.id}`} onClick={(event) => event.stopPropagation()}>
        <h2 id={`reset-title-${user.id}`}>重置登录密码</h2>
        <p className="muted">为 <strong>{displayName(user)}</strong>（<code>{user.username}</code>）设置新密码。保存后该用户所有已登录设备会立即退出。</p>
        {reset.isError && <InlineNotice tone="error">{reset.error instanceof Error ? reset.error.message : '重置失败，请重试。'}</InlineNotice>}
        <div className="field">
          <label htmlFor={`reset-password-${user.id}`}>新密码</label>
          <input id={`reset-password-${user.id}`} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} aria-invalid={tooShort} autoFocus />
          {tooShort && <span className="error-label">新密码至少需要 8 个字符。</span>}
        </div>
        <div className="field">
          <label htmlFor={`reset-confirm-${user.id}`}>确认新密码</label>
          <input id={`reset-confirm-${user.id}`} type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} aria-invalid={mismatch} />
          {mismatch && <span className="error-label">两次输入的密码不一致。</span>}
        </div>
        <div className="modal-actions">
          <button className="button" type="button" onClick={onClose} disabled={reset.isPending}>取消</button>
          <button className="button button-primary" type="button" disabled={!canSubmit} onClick={() => reset.mutate()}>{reset.isPending ? '正在重置…' : '确认重置'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function CreateUserDialog({ onClose }: { onClose: () => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [cap, setCap] = useState('60');
  const create = useMutation({
    mutationFn: () => api.admin.createUser({
      username: username.trim(), password, displayName: displayName.trim() || undefined, role,
      ...(cap.trim() ? { monthlyCapMinutes: Number(cap) } : {}),
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      onClose();
    },
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && password !== confirm;
  const capNumber = Number(cap);
  const invalidCap = Boolean(cap.trim()) && (!Number.isSafeInteger(capNumber) || capNumber < 0);
  const canSubmit = Boolean(username.trim()) && password.length >= 8 && password === confirm && !invalidCap && !create.isPending;
  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="create-user-title" onClick={(event) => event.stopPropagation()}>
        <h2 id="create-user-title">新增用户</h2>
        <p className="muted">创建后可将用户名和初始密码交给用户。用户登录后可在个人设置中自行修改密码。</p>
        {create.isError && <InlineNotice tone="error">{create.error instanceof Error ? create.error.message : '创建失败，请重试。'}</InlineNotice>}
        <div className="field">
          <label htmlFor="create-username">用户名</label>
          <input id="create-username" autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="create-display-name">显示名称（可选）</label>
          <input id="create-display-name" autoComplete="off" value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="create-role">角色</label>
          <select id="create-role" value={role} onChange={(event) => setRole(event.target.value as 'user' | 'admin')}>
            <option value="user">普通用户</option>
            <option value="admin">管理员</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="create-cap">个人月额度（分钟）</label>
          <input id="create-cap" type="number" min="0" step="1" value={cap} onChange={(event) => setCap(event.target.value)} aria-invalid={invalidCap} />
          {invalidCap && <span className="error-label">额度必须是非负整数。</span>}
        </div>
        <div className="field">
          <label htmlFor="create-password">初始密码</label>
          <input id="create-password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} aria-invalid={tooShort} />
          {tooShort && <span className="error-label">密码至少需要 8 个字符。</span>}
        </div>
        <div className="field">
          <label htmlFor="create-confirm">确认初始密码</label>
          <input id="create-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} aria-invalid={mismatch} />
          {mismatch && <span className="error-label">两次输入的密码不一致。</span>}
        </div>
        <div className="modal-actions">
          <button className="button" type="button" onClick={onClose} disabled={create.isPending}>取消</button>
          <button className="button button-primary" type="button" disabled={!canSubmit} onClick={() => create.mutate()}>{create.isPending ? '正在创建…' : '创建用户'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
