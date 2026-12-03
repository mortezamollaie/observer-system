import { useEffect, useRef, useState, useId } from 'react'
import { ChevronRight, Folder, FolderOpen, FolderPlus, Pencil, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'

export function FolderDialog({ title, children, onClose, busy }) {
  const ref = useRef(null)
  const titleId = useId()
  useEffect(() => {
    ref.current.showModal()
    ref.current.querySelector('input, select, [aria-haspopup="listbox"]')?.focus()
  }, [])
  return <dialog ref={ref} className="confirm-modal command-folder-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget && !busy) {
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    } }}>
    <button className="icon-button modal-close" type="button" disabled={busy} onClick={onClose} aria-label="Close folder dialog"><X size={17} /></button>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>
}

export default function CommandFolders({ folders, folderId, loading, failed, isAdmin, request, onBrowse, onCreated }) {
  const [creating, setCreating] = useState(false)
  const [editingFolder, setEditingFolder] = useState(null)
  const [deletingFolder, setDeletingFolder] = useState(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const actionTrigger = useRef(null)
  const current = folders.find((folder) => folder.id === folderId)
  const children = folders.filter((folder) => folder.parent_id === folderId)
  const ancestors = []
  const seen = new Set()
  let item = current
  while (item && !seen.has(item.id)) {
    seen.add(item.id)
    ancestors.unshift(item)
    item = folders.find((folder) => folder.id === item.parent_id)
  }
  function close() {
    setCreating(false)
    setEditingFolder(null)
    setDeletingFolder(null)
    actionTrigger.current?.focus()
  }
  function openAction(event, folder, action) {
    actionTrigger.current = event.currentTarget
    setError('')
    if (action === 'rename') {
      setName(folder.name)
      setEditingFolder(folder)
      setCreating(true)
    } else setDeletingFolder(folder)
  }
  function folderActions(folder) {
    return <div className="command-folder-actions">
      <button className="icon-button" type="button" disabled={loading} title="Rename folder" aria-label={`Rename folder ${folder.name}`} onClick={(event) => openAction(event, folder, 'rename')}><Pencil size={14} /></button>
      <button className="icon-button command-folder-delete" type="button" disabled={loading} title="Delete folder" aria-label={`Delete folder ${folder.name}`} onClick={(event) => openAction(event, folder, 'delete')}><Trash2 size={14} /></button>
    </div>
  }
  async function create(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await request(editingFolder ? `/api/v1/command-folders/${editingFolder.id}` : '/api/v1/command-folders', {
        method: editingFolder ? 'PATCH' : 'POST',
        body: JSON.stringify(editingFolder ? { name: name.trim() } : { name: name.trim(), parent_id: folderId }),
      })
      toast.success(editingFolder ? 'Folder renamed.' : 'Folder created.')
      close()
      await onCreated()
    } catch (error) { setError(error.message) }
    finally { setSaving(false) }
  }
  async function remove(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const result = await request(`/api/v1/command-folders/${deletingFolder.id}`, { method: 'DELETE' })
      const deletingCurrent = deletingFolder.id === folderId
      close()
      toast.success('Folder deleted. Command projects and subfolders were kept.')
      if (deletingCurrent) onBrowse(result.parent_id)
      else await onCreated()
    } catch (error) { setError(error.message) }
    finally { setSaving(false) }
  }
  return <section className="command-folders" aria-label="Command folders" aria-busy={loading}>
    {folderId && <div className="command-folders-toolbar">
      <nav className="command-folder-breadcrumbs" aria-label="Folder path">
        <button type="button" onClick={() => onBrowse(null)} aria-current={!folderId ? 'page' : undefined}><FolderOpen size={16} />Commands</button>
        {ancestors.map((folder) => <span key={folder.id}><ChevronRight size={14} aria-hidden="true" /><button type="button" onClick={() => onBrowse(folder.id)} aria-current={folder.id === folderId ? 'page' : undefined}>{folder.name}</button></span>)}
      </nav>
      <div className="command-folders-toolbar-actions">
        {isAdmin && current && folderActions(current)}
      </div>
    </div>}
    {failed ? <p className="command-folder-notice">Folders could not be loaded. Use Retry below.</p> : <div className="command-folder-grid">
      {children.map((folder) => <div className="command-folder-entry" key={folder.id}>
        <button className="command-folder-tile" type="button" onClick={() => onBrowse(folder.id)} disabled={loading}>
        <Folder className="command-folder-symbol" size={48} strokeWidth={1.4} fill="currentColor" aria-hidden="true" />
        <strong title={folder.name}>{folder.name}</strong>
        <small>{folder.project_count} {folder.project_count === 1 ? 'project' : 'projects'}{folder.folder_count > 0 ? ` · ${folder.folder_count} ${folder.folder_count === 1 ? 'folder' : 'folders'}` : ''}</small>
        </button>
        {isAdmin && folderActions(folder)}
      </div>)}
      {isAdmin && <button className="command-folder-tile command-folder-create" type="button" disabled={loading} onClick={(event) => { actionTrigger.current = event.currentTarget; setEditingFolder(null); setName(''); setError(''); setCreating(true) }}>
        <FolderPlus size={48} strokeWidth={1.4} aria-hidden="true" /><strong>New folder</strong><small>{folderId ? 'Create a subfolder' : 'Organize your commands'}</small>
      </button>}
      {!loading && !isAdmin && children.length === 0 && <p className="command-folder-notice">No subfolders here.</p>}
    </div>}
    {creating && <FolderDialog title={editingFolder ? 'Rename folder' : 'Create folder'} busy={saving} onClose={close}>
      <p>{editingFolder ? 'Choose a new name. Folder contents will stay in place.' : `Create in ${current ? current.name : 'Commands'}.`}</p>
      <form onSubmit={create}>
        <label htmlFor="command-folder-name">Folder name<input id="command-folder-name" autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Deployments" aria-describedby={error ? 'folder-create-error' : undefined} /></label>
        {error && <p className="command-folder-error" id="folder-create-error" role="alert">{error}</p>}
        <div className="modal-actions"><button className="secondary-button" type="button" disabled={saving} onClick={close}>Cancel</button><button className="primary-button" disabled={saving || !name.trim()}>{saving ? 'Saving…' : editingFolder ? 'Save name' : 'Create folder'}</button></div>
      </form>
    </FolderDialog>}
    {deletingFolder && <FolderDialog title={`Delete ${deletingFolder.name}?`} busy={saving} onClose={close}>
      <p>Command projects and subfolders will be moved to {folders.find((folder) => folder.id === deletingFolder.parent_id)?.name || 'Commands (root)'}. No commands or execution history will be deleted. Subfolders with duplicate names will receive a numbered suffix.</p>
      <form onSubmit={remove}>
        {error && <p className="command-folder-error" role="alert">{error}</p>}
        <div className="modal-actions"><button className="secondary-button" type="button" disabled={saving} onClick={close}>Cancel</button><button className="primary-button command-folder-confirm-delete" disabled={saving}>{saving ? 'Deleting…' : 'Delete folder'}</button></div>
      </form>
    </FolderDialog>}
  </section>
}
