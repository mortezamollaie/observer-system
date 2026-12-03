import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, Search, ShieldCheck, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const PAGE_SIZE = 10
const FEATURES = [
  { key: 'commands', label: 'Commands' },
  { key: 'deployments', label: 'Deployments' },
  { key: 'containers', label: 'Containers' },
]

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function selectedItems(account, feature, options) {
  const stored = account.feature_permissions?.[feature]
  const values = Array.isArray(stored) ? stored : stored === true ? ['*'] : []
  if (values.includes('*')) return options.map((option) => option.id)
  const selected = new Set(values.map(String))
  return options.filter((option) => selected.has(option.id)).map((option) => option.id)
}

export default function PermissionsPage({ onSessionExpired }) {
  const [users, setUsers] = useState([])
  const [options, setOptions] = useState({ commands: [], deployments: [], containers: [] })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [page, setPage] = useState(1)
  const [savingUserId, setSavingUserId] = useState(null)
  const [editor, setEditor] = useState(null)
  const [search, setSearch] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setLoadError('')

    Promise.all([
      fetch('/api/v1/users', { credentials: 'include', cache: 'no-store', signal: controller.signal }),
      fetch('/api/v1/users/permissions/options', { credentials: 'include', cache: 'no-store', signal: controller.signal }),
    ])
      .then(async ([usersResponse, optionsResponse]) => {
        const [usersPayload, optionsPayload] = await Promise.all([
          usersResponse.json().catch(() => ({})),
          optionsResponse.json().catch(() => ({})),
        ])
        if (usersResponse.status === 401 || optionsResponse.status === 401) {
          onSessionExpired()
          throw new Error('Your session has expired. Sign in again.')
        }
        if (!usersResponse.ok) throw new Error(detailFrom(usersPayload, 'Could not load users.'))
        if (!optionsResponse.ok) throw new Error(detailFrom(optionsPayload, 'Could not load permission options.'))
        return { usersPayload, optionsPayload }
      })
      .then(({ usersPayload, optionsPayload }) => {
        if (!active) return
        setUsers(Array.isArray(usersPayload) ? usersPayload : [])
        setOptions(Object.fromEntries(FEATURES.map(({ key }) => [key, Array.isArray(optionsPayload?.[key]) ? optionsPayload[key] : []])))
      })
      .catch((error) => {
        if (active && error.name !== 'AbortError') {
          setLoadError(error.message || 'Could not load permission options.')
          toast.error(error.message || 'Could not load permission options.')
        }
      })
      .finally(() => { if (active) setLoading(false) })

    return () => {
      active = false
      controller.abort()
    }
  }, [reloadToken, onSessionExpired])

  function openEditor(account, feature) {
    setEditor({ account, feature, selected: selectedItems(account, feature, options[feature]) })
    setSearch('')
  }

  function toggleOption(optionId) {
    setEditor((current) => {
      if (!current) return current
      const selected = new Set(current.selected)
      if (selected.has(optionId)) selected.delete(optionId)
      else selected.add(optionId)
      return { ...current, selected: [...selected] }
    })
  }

  async function savePermissions() {
    if (!editor || savingUserId !== null) return
    const account = users.find((item) => item.id === editor.account.id) || editor.account
    const nextPermissions = Object.fromEntries(FEATURES.map(({ key }) => [
      key,
      key === editor.feature ? editor.selected : selectedItems(account, key, options[key]),
    ]))
    setSavingUserId(account.id)
    try {
      const response = await fetch(`/api/v1/users/${account.id}/permissions`, {
        method: 'PUT',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextPermissions),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has expired. Sign in again.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Could not update permissions.'))
      setUsers((current) => current.map((item) => item.id === payload.id ? payload : item))
      setEditor(null)
      toast.success(`${FEATURES.find((item) => item.key === editor.feature)?.label || 'User'} access updated.`)
    } catch (error) {
      toast.error(error.message || 'Could not update permissions.')
    } finally {
      setSavingUserId(null)
    }
  }

  const pageCount = Math.max(1, Math.ceil(users.length / PAGE_SIZE))
  const pageUsers = users.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const editorFeature = FEATURES.find((feature) => feature.key === editor?.feature)
  const editorOptions = editor ? options[editor.feature] : []
  const visibleOptions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return editorOptions
    return editorOptions.filter((option) => `${option.label} ${option.detail}`.toLocaleLowerCase().includes(query))
  }, [editorOptions, search])

  return (
    <div className="servers-page users-page">
      <header className="servers-page-heading"><div><h1>Permissions</h1></div></header>
      <section className="user-list-section" aria-label="User permissions">
        <p className="permissions-page-note"><ShieldCheck size={15} /> Choose the specific existing items each user can access. Creating and archiving remain administrator-only.</p>
        {loadError && <button className="server-secondary-button user-retry" type="button" onClick={() => setReloadToken((token) => token + 1)}><RefreshCw size={14} /> Retry</button>}
        <div className="server-table-scroll user-table-wrap" aria-busy={loading || savingUserId !== null}>
          <table className="server-table user-table permissions-table">
            <thead><tr><th scope="col">User</th>{FEATURES.map((feature) => <th scope="col" key={feature.key}>{feature.label}</th>)}</tr></thead>
            <tbody>
              {loading && <tr><td colSpan="4"><LoadingState className="user-table-loading">Loading permissions</LoadingState></td></tr>}
              {!loading && pageUsers.map((account) => (
                <tr key={account.id}>
                  <td><strong>{account.full_name || 'Unnamed user'}</strong>{account.is_admin && <span className="user-admin-badge">Admin</span>}<small className="permission-user-email">{account.email}</small></td>
                  {FEATURES.map((feature) => {
                    const selectedCount = selectedItems(account, feature.key, options[feature.key]).length
                    return <td className="permission-cell" key={feature.key}>
                      {account.is_admin
                        ? <span className="permission-always">Always allowed</span>
                        : <button className="permission-select-button" type="button" disabled={loading || savingUserId !== null} onClick={() => openEditor(account, feature.key)} aria-label={`Choose ${feature.label} for ${account.full_name}`}>
                            <span>{selectedCount ? `${selectedCount} selected` : 'Select items'}</span><ChevronRight size={14} aria-hidden="true" />
                          </button>}
                    </td>
                  })}
                </tr>
              ))}
              {!loading && users.length === 0 && <tr><td className="user-empty-cell" colSpan="4">No users have been added yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {!loading && users.length > PAGE_SIZE && (
          <nav className="user-pagination" aria-label="Permission pages">
            <span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, users.length)} of {users.length}</span>
            <div>
              <button className="server-page-button" type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={17} /></button>
              <span>Page {page} of {pageCount}</span>
              <button className="server-page-button" type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page >= pageCount} aria-label="Next page"><ChevronRight size={17} /></button>
            </div>
          </nav>
        )}
      </section>

      {editor && editorFeature && <div className="user-modal-backdrop permission-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && savingUserId === null) setEditor(null) }}>
        <section className="user-modal permission-modal" role="dialog" aria-modal="true" aria-labelledby="permission-modal-title" onKeyDown={(event) => { if (event.key === 'Escape' && savingUserId === null) setEditor(null) }}>
          <header className="permission-modal-heading">
            <div><h2 id="permission-modal-title">{editorFeature.label} access</h2><p>Choose items for {editor.account.full_name || editor.account.email}.</p></div>
            <button className="icon-button" type="button" disabled={savingUserId !== null} onClick={() => setEditor(null)} aria-label="Close permissions"><X size={16} /></button>
          </header>
          <label className="permission-search"><Search size={15} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${editorFeature.label.toLowerCase()}`} aria-label={`Search ${editorFeature.label}`} /></label>
          <div className="permission-selection-actions">
            <span>{editor.selected.length} of {editorOptions.length} selected</span>
            <div><button type="button" onClick={() => setEditor((current) => current && ({ ...current, selected: editorOptions.map((option) => option.id) }))}>Select all</button><button type="button" onClick={() => setEditor((current) => current && ({ ...current, selected: [] }))}>Clear</button></div>
          </div>
          <div className="permission-options-list" aria-label={`${editorFeature.label} options`}>
            {visibleOptions.map((option) => <label className="permission-option" key={option.id}>
              <input type="checkbox" checked={editor.selected.includes(option.id)} onChange={() => toggleOption(option.id)} />
              <span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
            </label>)}
            {visibleOptions.length === 0 && <p className="permission-options-empty">{editorOptions.length ? 'No matching items.' : `No ${editorFeature.label.toLowerCase()} are available yet.`}</p>}
          </div>
          <footer className="permission-modal-actions">
            <button className="server-secondary-button" type="button" onClick={() => setEditor(null)} disabled={savingUserId !== null}>Cancel</button>
            <button className="server-primary-button" type="button" onClick={() => void savePermissions()} disabled={savingUserId !== null}>
              {savingUserId === editor.account.id ? <LoaderCircle className="server-spin" size={15} /> : <ShieldCheck size={15} />}
              {savingUserId === editor.account.id ? 'Saving…' : 'Save access'}
            </button>
          </footer>
        </section>
      </div>}
    </div>
  )
}
