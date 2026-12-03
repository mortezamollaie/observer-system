import { Check, CircleAlert, LockKeyhole } from 'lucide-react'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner.jsx'

export function ProjectSetupSteps({ currentStep }) {
  const steps = [
    { title: 'Project', detail: 'Server & repository' },
    { title: 'Build', detail: 'Source & environment' },
    { title: 'Domain', detail: 'Routing & HTTPS' },
  ]

  return (
    <nav className="project-pool-project-steps" aria-label="Project setup steps">
      <ol>
        {steps.map((step, index) => {
          const complete = index + 1 < currentStep
          const current = index + 1 === currentStep
          return (
            <li className={`project-pool-project-step${current ? ' is-current' : ''}${complete ? ' is-complete' : ''}`} key={step.title} aria-current={current ? 'step' : undefined}>
              <span aria-hidden="true">{complete ? <Check size={14} /> : index + 1}</span>
              <div><strong>{step.title}</strong><small>{step.detail}</small><span className="server-visually-hidden">{complete ? 'Completed' : current ? 'Current step' : 'Upcoming'}</span></div>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export function SetupProgress({ state = 'running', label, detail }) {
  const running = state === 'running' || state === 'checking' || state === 'scanning'
  const complete = state === 'success'
  const failed = state === 'failed'
  return (
    <div className={`project-setup-progress is-${running ? 'running' : state}`} role="status" aria-live="polite" aria-atomic="true">
      <div className="project-setup-progress-heading">
        <span className="project-setup-progress-label">
          {running ? <LoadingSpinner size={15} /> : complete ? <Check className="project-setup-check" size={15} aria-hidden="true" /> : failed ? <CircleAlert size={15} aria-hidden="true" /> : null}
          <strong>{label}</strong>
        </span>
        <small>{running ? 'In progress' : complete ? 'Complete' : failed ? 'Needs attention' : 'Waiting'}</small>
      </div>
      <div className="project-setup-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={complete ? 100 : undefined} aria-valuetext={running ? 'In progress' : complete ? 'Complete' : failed ? 'Failed' : 'Waiting'}>
        <span />
      </div>
      {detail && <p>{detail}</p>}
    </div>
  )
}

export function SetupStageHeading({ number, title, state = 'waiting' }) {
  const labels = { waiting: 'Waiting', ready: 'Ready', running: 'Running', success: 'Complete', failed: 'Needs attention' }
  return <header className="project-setup-stage-heading">
    <div><span className={`project-setup-stage-number is-${state}`} aria-hidden="true">{state === 'success' ? <Check size={13} /> : number}</span><h2>{title}</h2></div>
    <span className={`project-setup-stage-state is-${state}`}>{labels[state]}</span>
  </header>
}

export function SetupPending({ children }) {
  return <div className="project-setup-pending"><LockKeyhole size={16} aria-hidden="true" /><p>{children}</p></div>
}

export function SetupLoading({ label = 'Loading project setup', skeletonCount = 3 }) {
  return <div className="project-setup-loading" role="status" aria-live="polite" aria-busy="true">
    <div className="project-setup-loading-label"><LoadingSpinner size={16} /><span>{label}</span></div>
    <div className="project-setup-skeleton-grid" style={{ '--setup-skeleton-columns': skeletonCount }} aria-hidden="true">
      {Array.from({ length: skeletonCount }, (_, index) => <div className="project-setup-skeleton" key={index}><span /><span /><span /></div>)}
    </div>
  </div>
}
