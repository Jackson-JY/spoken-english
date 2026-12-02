import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import type { AdminUser } from '../../lib/types';
import { displayName, formatDate, formatNumber } from '../../lib/format';
import { normalizeUsers } from './utils';
import { Badge, EmptyState, ErrorState, InlineNotice, LoadingState, PageHeader } from '../../components/Ui';

export function AdminUsersPage() {
  const usersQuery = useQuery({ queryKey: ['admin', 'users'], queryFn: api.admin.users });
  if (usersQuery.isLoading) return <LoadingState label="正在加载用户" />;
  if (usersQuery.isError || !usersQuery.data) return <ErrorState error={usersQuery.error} retry={() => void usersQuery.refetch()} />;
  const users = normalizeUsers(usersQuery.data);
  return <div><PageHeader eyebrow="USER MANAGEMENT" title="用户管理" description="编辑账号状态与个人月度送评额度。默认不展示用户音频和转写正文。" />{users.length === 0 ? <EmptyState title="没有用户记录" description="后端尚未返回用户。" /> : <section className="card table-card"><div className="table-scroll"><table><caption className="sr-only">用户状态与额度列表</caption><thead><tr><th scope="col">用户</th><th scope="col">角色</th><th scope="col">状态</th><th scope="col">本月已用</th><th scope="col">个人月额度（分钟）</th><th scope="col">最近活跃</th><th scope="col">操作</th></tr></thead><tbody>{users.map((user) => <UserRow key={user.id} user={user} />)}</tbody></table></div></section>}</div>;
}

function UserRow({ user }: { user: AdminUser }) {
  const [status, setStatus] = useState(user.status ?? 'active');
  const [cap, setCap] = useState(String(user.monthlyCapMinutes ?? ''));
  useEffect(() => { setStatus(user.status ?? 'active'); setCap(String(user.monthlyCapMinutes ?? '')); }, [user]);
  const update = useMutation({
    mutationFn: () => api.admin.updateUser(user.id, { status, ...(cap.trim() ? { monthlyCapMinutes: Number(cap) } : {}) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }); void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] }); },
  });
  const capNumber = Number(cap);
  const invalid = Boolean(cap.trim()) && (!Number.isFinite(capNumber) || capNumber < 0);
  const knownStatus = status === 'active' || status === 'disabled';
  return <tr><td><div className="table-user"><span className="avatar">{displayName(user).slice(0, 1).toUpperCase()}</span><div><strong>{displayName(user)}</strong><code>{user.username}</code></div></div></td><td><Badge>{user.role === 'admin' ? '管理员' : '用户'}</Badge></td><td><label className="sr-only" htmlFor={`status-${user.id}`}>{displayName(user)} 的状态</label><select id={`status-${user.id}`} className="compact-select" value={status} onChange={(event) => setStatus(event.target.value)} disabled={update.isPending}>{!knownStatus && <option value={status}>{status}</option>}<option value="active">正常</option><option value="disabled">停用</option></select></td><td>{formatNumber(user.usedMinutes)} 分钟</td><td><label className="sr-only" htmlFor={`cap-${user.id}`}>{displayName(user)} 的个人月额度</label><input id={`cap-${user.id}`} className="compact-input" type="number" min="0" step="1" value={cap} onChange={(event) => setCap(event.target.value)} aria-invalid={invalid} /></td><td>{formatDate(user.lastActiveAt, true)}</td><td>{update.isSuccess && <span className="save-label">已保存</span>}{update.isError && <span className="error-label">{update.error instanceof Error ? update.error.message : '保存失败'}</span>}<button className="button button-small" type="button" disabled={invalid || update.isPending} onClick={() => update.mutate()}>{update.isPending ? '保存中…' : '保存'}</button></td></tr>;
}
