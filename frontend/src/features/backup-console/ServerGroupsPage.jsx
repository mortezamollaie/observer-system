import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { KeyRound, Plus, Shield, Trash2, UsersRound } from 'lucide-react'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const emptyGroup = { name: '', description: '', ssh_username: '', ssh_port: '', ssh_private_key: '' }
const roleOptions = [
  { value: 'viewer', label: 'Viewer', detail: 'Read server status and history' },
  { value: 'operator', label: 'Operator', detail: 'Run saved command projects' },
  { value: 'maintainer', label: 'Maintainer', detail: 'Use terminal, logs, and service operations' },
]

export default function ServerGroupsPage({ onSessionExpired }) {
  const [groups, setGroups] = useState([])
  const [users, setUsers] = useState([])
  const [members, setMembers] = useState({})
  const [form, setForm] = useState(emptyGroup)
  const [editingId, setEditingId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  async function request(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = response.status === 204 ? {} : await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session expired. Sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'The request could not be completed.')
    return payload
  }

  async function load() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const [groupData, userData] = await Promise.all([request('/api/v1/server-groups'), request('/api/v1/users')])
      setGroups(groupData)
      setUsers(userData.filter((user) => user.is_active))
    } catch (loadError) {
      setLoadFailed(true)
      toast.error(loadError.message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  async function saveGroup(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const payload = { ...form, ssh_port: form.ssh_port ? Number(form.ssh_port) : null, ssh_private_key: form.ssh_private_key || null }
      await request(editingId ? '/api/v1/server-groups/' + editingId : '/api/v1/server-groups', {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      })
      setForm(emptyGroup)
      setEditingId(null)
      toast.success(editingId ? 'Server group updated.' : 'Server group created.')
      await load()
    } catch (saveError) {
      toast.error(saveError.message)
    } finally {
      setSaving(false)
    }
  }

  function editGroup(group) {
    setEditingId(group.id)
    setForm({ name: group.name, description: group.description || '', ssh_username: group.ssh_username || '', ssh_port: group.ssh_port ? String(group.ssh_port) : '', ssh_private_key: '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function deleteGroup(group) {
    if (!window.confirm('Delete the ' + group.name + ' group? Servers become ungrouped; their history is kept.')) return
    try {
      await request('/api/v1/server-groups/' + group.id, { method: 'DELETE' })
      toast.success('Server group deleted.')
      await load()
    } catch (deleteError) { toast.error(deleteError.message) }
  }

  async function updateMember(group, userId, role) {
    const isExistingMember = group.members.some((member) => member.user_id === userId)
    try {
      await request('/api/v1/server-groups/' + group.id + '/members/' + userId, { method: 'PUT', body: JSON.stringify({ role }) })
      toast.success(isExistingMember ? 'Member role updated.' : 'Member added to group.')
      await load()
    } catch (membershipError) { toast.error(membershipError.message) }
  }

  async function removeMember(group, userId) {
    try {
      await request('/api/v1/server-groups/' + group.id + '/members/' + userId, { method: 'DELETE' })
      toast.success('Member removed from group.')
      await load()
    } catch (membershipError) { toast.error(membershipError.message) }
  }

  async function addMember(group) {
    const selection = members[group.id] || { user_id: '', role: 'viewer' }
    if (!selection.user_id) return
    await updateMember(group, Number(selection.user_id), selection.role)
    setMembers((current) => ({ ...current, [group.id]: { user_id: '', role: selection.role } }))
  }

  const userOptions = users.map((user) => ({ value: String(user.id), label: user.full_name || user.email, detail: user.email }))

  return <div className="server-page-frame">
    <section className="page-heading"><div><h1>Server groups</h1><p className="muted">Control which teams can see and operate each set of servers.</p></div></section>
    <section className="users-layout">
      <article className="create-user-card">
        <div className="card-heading"><div className="card-icon"><UsersRound size={19} /></div><div><h2>{editingId ? 'Edit server group' : 'Create a server group'}</h2><p>Shared SSH credentials override per-server keys when configured.</p></div></div>
        <form className="user-form" onSubmit={saveGroup}>
          <label>Group name<input required maxLength="160" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Production" /></label>
          <label>Description<input maxLength="2000" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Production application servers" /></label>
          <div className="form-columns"><label>Shared SSH username<input value={form.ssh_username} onChange={(event) => setForm({ ...form, ssh_username: event.target.value })} placeholder="Use each server's setting" /></label><label>Shared SSH port<input type="number" min="1" max="65535" value={form.ssh_port} onChange={(event) => setForm({ ...form, ssh_port: event.target.value })} placeholder="Use each server's setting" /></label></div>
          <label>Shared private key<textarea minLength={form.ssh_private_key ? 32 : undefined} value={form.ssh_private_key} onChange={(event) => setForm({ ...form, ssh_private_key: event.target.value })} placeholder={editingId ? 'Leave empty to keep the current key' : 'Optional unless servers use this group credential'} /><small><KeyRound size={13} /> Encrypted before storage and never returned to the browser.</small></label>
          <div className="command-form-actions"><button className="primary-button" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save group' : 'Create group'}</button>{editingId && <button className="secondary-button" type="button" onClick={() => { setEditingId(null); setForm(emptyGroup) }}>Cancel</button>}</div>
        </form>
      </article>
      <article className="users-card">
        <div className="users-card-header"><div><h2>Access groups</h2>{!loading && <p>{groups.length} group{groups.length === 1 ? '' : 's'}</p>}</div></div>
        {loading ? <LoadingState className="empty-state" spinnerSize={19}>Loading server groups</LoadingState> : loadFailed ? <div className="empty-state"><button className="secondary-button compact" type="button" onClick={load}>Retry</button></div> : groups.length === 0 ? <p className="empty-state">Create a group and assign servers and users to it.</p> : <div className="server-group-list">
          {groups.map((group) => <section className="server-group-item" key={group.id}>
            <header><div><h3>{group.name}</h3><p>{group.description || 'No description'} · {group.server_count} servers · {group.members.length} members</p></div><div className="bucket-actions"><button className="text-button" onClick={() => editGroup(group)}>Edit</button><button className="icon-button" aria-label={'Delete ' + group.name} onClick={() => deleteGroup(group)}><Trash2 size={15} /></button></div></header>
            <small className="server-group-credential"><Shield size={14} /> {group.ssh_credentials_configured ? 'Shared SSH: ' + (group.ssh_username || 'server user') + ' · port ' + (group.ssh_port || 'server port') : 'Uses per-server SSH credentials'}</small>
            <div className="server-group-members">
              {group.members.map((member) => <div className="server-group-member" key={member.user_id}>
                <span><strong>{member.full_name}</strong><small>{member.email}</small></span>
                <CustomSelect value={member.role} onChange={(role) => updateMember(group, member.user_id, role)} options={roleOptions} ariaLabel={'Role for ' + member.full_name} />
                <button className="icon-button" aria-label={'Remove ' + member.full_name} onClick={() => removeMember(group, member.user_id)}><Trash2 size={14} /></button>
              </div>)}
              <div className="server-group-add-member">
                <CustomSelect value={members[group.id]?.user_id || ''} onChange={(user_id) => setMembers((current) => ({ ...current, [group.id]: { user_id, role: current[group.id]?.role || 'viewer' } }))} options={userOptions.filter((option) => !group.members.some((member) => String(member.user_id) === option.value))} placeholder="Choose a user" ariaLabel={'Add member to ' + group.name} />
                <CustomSelect value={members[group.id]?.role || 'viewer'} onChange={(role) => setMembers((current) => ({ ...current, [group.id]: { ...current[group.id], role } }))} options={roleOptions} ariaLabel="New member role" />
                <button className="secondary-button compact" type="button" onClick={() => addMember(group)} disabled={!members[group.id]?.user_id}>Add</button>
              </div>
            </div>
          </section>)}
        </div>}
      </article>
    </section>
  </div>
}
