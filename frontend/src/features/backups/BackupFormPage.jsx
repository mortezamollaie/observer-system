import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Archive, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './BackupPage.css'

const DATABASE_LABELS = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  mongodb: 'MongoDB',
  redis: 'Redis',
}

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'Observer could not complete the backup request.'
}

function emptyForm() {
  return { target: '', database_type: '', backup_name: '', bucket_id: '', prefix: '', schedule_hours: '24', is_active: true }
}

export default function BackupFormPage({ jobId = null, onNavigate, onSessionExpired }) {
  const editing = jobId !== null
  const [form, setForm] = useState(emptyForm)
  const [containers, setContainers] = useState([])
  const [buckets, setBuckets] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [optionsReady, setOptionsReady] = useState(false)

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(errorMessage(payload))
    return payload
  }

  async function loadPage(signal) {
    setLoading(true)
    setLoadError('')
    try {
      const [options, current] = await Promise.all([
        request('/api/v1/container-backups/options', { signal }),
        editing ? request('/api/v1/container-backups?run_limit=1', { signal }) : Promise.resolve(null),
      ])
      const optionsContainers = Array.isArray(options.containers) ? options.containers : []
      const optionBuckets = Array.isArray(options.buckets) ? options.buckets : []
      setBuckets(optionBuckets)
      const jobs = current?.jobs || []
      const existing = editing ? jobs.find((job) => String(job.id) === String(jobId)) : null
      const targetValue = (serverId, containerId) => `${serverId}:${containerId}`
      let availableContainers = optionsContainers
      if (existing && !availableContainers.some((container) => container.server_id === existing.server_id && container.container_id === existing.container_id)) {
        availableContainers = [{
          server_id: existing.server_id,
          server_name: existing.server_name,
          server_address: '',
          container_id: existing.container_id,
          container_name: existing.container_name,
          image: '',
          database_type: existing.database_type,
          ssh_ready: true,
          docker_ready: true,
          is_stopped: true,
        }, ...availableContainers]
      }
      setContainers(availableContainers)
      if (editing && !existing) throw new Error('Backup plan not found.')
      if (existing) {
        setForm({
          target: targetValue(existing.server_id, existing.container_id),
          database_type: existing.database_type,
          backup_name: existing.backup_name,
          bucket_id: String(existing.bucket_id),
          prefix: existing.prefix || '',
          schedule_hours: String(existing.schedule_hours),
          is_active: existing.is_active,
        })
        if (!optionBuckets.some((bucket) => String(bucket.id) === String(existing.bucket_id))) {
          setBuckets([{ id: existing.bucket_id, name: existing.bucket_name, account_name: 'Current bucket', prefix: existing.prefix }, ...optionBuckets])
        }
      } else {
        const firstContainer = availableContainers[0]
        const firstBucket = optionBuckets[0]
        setForm({
          ...emptyForm(),
          target: firstContainer ? targetValue(firstContainer.server_id, firstContainer.container_id) : '',
          database_type: firstContainer?.database_type || '',
          backup_name: firstContainer?.container_name?.replace(/[^A-Za-z0-9._ -]/g, '') || '',
          bucket_id: firstBucket ? String(firstBucket.id) : '',
          prefix: '',
        })
      }
      setOptionsReady(true)
    } catch (error) {
      if (!signal?.aborted) {
        setLoadError('failed')
        toastAppError(error, 'Observer could not load backup options.')
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadPage(controller.signal)
    return () => controller.abort()
  }, [jobId])

  const targetOptions = useMemo(() => containers.map((container) => ({
    value: `${container.server_id}:${container.container_id}`,
    label: container.container_name,
    detail: `${container.server_name}${container.is_stopped ? ' · Stopped' : ''}`,
  })), [containers])
  const selectedContainer = useMemo(() => containers.find(
    (container) => `${container.server_id}:${container.container_id}` === form.target,
  ), [containers, form.target])
  const bucketOptions = useMemo(() => buckets.map((bucket) => ({
    value: String(bucket.id),
    label: bucket.name,
    detail: bucket.account_name,
  })), [buckets])
  const databaseOptions = Object.entries(DATABASE_LABELS).map(([value, label]) => ({ value, label }))

  function setField(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
  }

  async function save(event) {
    event.preventDefault()
    const [serverId, containerId] = form.target.split(':')
    if (!serverId || !containerId || !form.bucket_id || !form.database_type) {
      toast.error('Select a container, database type, and S3 bucket.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        server_id: Number(serverId),
        container_id: containerId,
        database_type: form.database_type,
        backup_name: form.backup_name.trim(),
        bucket_id: Number(form.bucket_id),
        prefix: form.prefix.trim(),
        schedule_hours: Number(form.schedule_hours),
        is_active: form.is_active,
      }
      await request(editing ? `/api/v1/container-backups/${jobId}` : '/api/v1/container-backups', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      })
      toast.success(editing ? 'Backup plan updated.' : 'Backup plan created.')
      onNavigate('/backups')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="server-page-frame command-center backup-page"><LoadingState className="command-empty-state" spinnerSize={20}>Loading backup plan</LoadingState></div>

  return <div className="server-page-frame command-center backup-page backup-form-page">
    <header className="page-heading backup-heading">
      <div className="backup-form-title"><h1>{editing ? 'Edit backup plan' : 'New backup plan'}</h1></div>
      <button className="secondary-button compact" type="button" onClick={() => onNavigate('/backups')}><ArrowLeft size={14} aria-hidden="true" />Back to backups</button>
    </header>

    {loadError ? <div className="backup-empty-state backup-form-empty">
      <Archive size={22} aria-hidden="true" />
      <button className="secondary-button compact" type="button" onClick={() => { const controller = new AbortController(); void loadPage(controller.signal) }}>Retry</button>
    </div> : !optionsReady ? null : <form className="backup-form" onSubmit={save}>
      <section className="backup-form-section" aria-labelledby="backup-source-title">
        <header className="backup-form-section-heading"><Archive size={16} aria-hidden="true" /><h2 id="backup-source-title">Database source</h2></header>
        <div className="backup-form-grid">
          <label className="backup-field">Container<CustomSelect value={form.target} onChange={(value) => {
            const next = containers.find((container) => `${container.server_id}:${container.container_id}` === value)
            setField('target', value)
            if (next?.database_type) setField('database_type', next.database_type)
            if (next?.container_name) setField('backup_name', next.container_name)
          }} options={targetOptions} placeholder="Select a running container" ariaLabel="Database container" />
          </label>
          <label className="backup-field">Database type<CustomSelect value={form.database_type} onChange={(value) => setField('database_type', value)} options={databaseOptions} placeholder="Select database type" ariaLabel="Database type" /></label>
          <label className="backup-field">Backup name<input value={form.backup_name} onChange={(event) => setField('backup_name', event.target.value)} maxLength={120} pattern="[A-Za-z0-9][A-Za-z0-9._ -]{0,119}" autoComplete="off" required /></label>
        </div>
      </section>

      <section className="backup-form-section" aria-labelledby="backup-destination-title">
        <header className="backup-form-section-heading"><Archive size={16} aria-hidden="true" /><h2 id="backup-destination-title">Storage and schedule</h2></header>
        <div className="backup-form-grid">
          <label className="backup-field">S3 bucket<CustomSelect value={form.bucket_id} onChange={(value) => {
            const bucket = buckets.find((item) => String(item.id) === value)
            setField('bucket_id', value)
          }} options={bucketOptions} placeholder="Select a bucket" ariaLabel="S3 bucket" /></label>
          <label className="backup-field">S3 prefix<input value={form.prefix} onChange={(event) => setField('prefix', event.target.value)} maxLength={1024} placeholder="database/production" /></label>
          <div className="backup-schedule-row">
            <label className="backup-field">Every (hours)<input type="number" min="1" max="720" step="1" value={form.schedule_hours} onChange={(event) => setField('schedule_hours', event.target.value)} required /></label>
            <button
              className={`backup-active-field${form.is_active ? ' is-active' : ''}`}
              type="button"
              role="switch"
              aria-checked={form.is_active}
              onClick={() => setField('is_active', !form.is_active)}
            >
              <span>Schedule active</span>
              <span className="backup-active-switch" aria-hidden="true"><i /></span>
            </button>
          </div>
        </div>
      </section>

      {selectedContainer && (!selectedContainer.ssh_ready || !selectedContainer.docker_ready) && <div className="backup-form-error" role="alert">Verify SSH host key and Docker access for this server before saving.</div>}
      {containers.length === 0 && <div className="backup-form-error" role="status">No running containers are available.</div>}
      {buckets.length === 0 && <div className="backup-form-error" role="status">No active S3 buckets are available.</div>}
      <div className="backup-form-actions">
        <button className="secondary-button" type="button" onClick={() => onNavigate('/backups')}>Cancel</button>
        <button className="primary-button" type="submit" disabled={saving || containers.length === 0 || buckets.length === 0 || !selectedContainer?.ssh_ready || !selectedContainer?.docker_ready}>
          {saving ? <><LoadingSpinner size={14} />Saving…</> : <><Save size={14} aria-hidden="true" />{editing ? 'Save changes' : 'Create backup plan'}</>}
        </button>
      </div>
    </form>}
  </div>
}
