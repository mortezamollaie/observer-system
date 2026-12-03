import { Activity, Bell, Server as ServerIcon, ShieldCheck } from 'lucide-react'

export default function SignInPreview() {
  return (
    <aside className="auth-preview" aria-label="Observer server monitoring dashboard preview">
      <div className="auth-preview-glow auth-preview-glow-one" aria-hidden="true" />
      <div className="auth-preview-glow auth-preview-glow-two" aria-hidden="true" />
      <div className="auth-preview-content">
        <div className="preview-intro">
          <span className="preview-eyebrow"><Activity size={14} aria-hidden="true" /> SERVER OBSERVABILITY</span>
          <h2>Every server.<br /><span>One clear view.</span></h2>
          <p>Connection health, resource trends, and alerts together in one place.</p>
        </div>

        <div className="preview-window">
          <div className="preview-window-bar" aria-hidden="true">
            <span className="window-dot window-dot-red" />
            <span className="window-dot window-dot-yellow" />
            <span className="window-dot window-dot-green" />
            <span className="preview-window-address">app.observer <b>/</b> report</span>
            <span className="preview-window-label">DASHBOARD PREVIEW</span>
          </div>
          <div className="preview-dashboard" aria-hidden="true">
            <div className="preview-dashboard-heading">
              <div><span>OVERVIEW</span><h3>Infrastructure health</h3></div>
              <span className="preview-range">Last 24 hours <b>⌄</b></span>
            </div>

            <div className="preview-metric-grid">
              <div className="preview-metric-card"><span>Monitored servers</span><strong>12</strong><small><i className="preview-dot preview-dot-blue" /> SSH checks active</small></div>
              <div className="preview-metric-card"><span>Average CPU</span><strong>38<em>%</em></strong><small className="preview-good"><Activity size={12} /> Stable this hour</small></div>
              <div className="preview-metric-card"><span>Average disk</span><strong>64<em>%</em></strong><small><i className="preview-dot preview-dot-amber" /> Across all servers</small></div>
            </div>

            <div className="preview-dashboard-body">
              <section className="preview-chart-card">
                <div className="preview-card-heading"><div><span>RESOURCE TREND</span><h4>CPU usage</h4></div><span className="preview-chart-key"><i /> CPU</span></div>
                <div className="preview-chart" role="img" aria-label="Illustrative CPU usage trend">
                  <span className="preview-chart-y preview-chart-y-top">80%</span>
                  <span className="preview-chart-y preview-chart-y-mid">40%</span>
                  <span className="preview-chart-y preview-chart-y-bottom">0%</span>
                  <svg viewBox="0 0 520 140" preserveAspectRatio="none" aria-hidden="true">
                    <defs><linearGradient id="preview-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#3f6df6" stopOpacity=".19" /><stop offset="100%" stopColor="#3f6df6" stopOpacity="0" /></linearGradient></defs>
                    <path className="preview-chart-area" d="M0 102 C22 96 30 73 54 82 S89 104 111 82 S142 61 166 74 S198 92 222 62 S255 54 276 67 S309 89 331 61 S363 46 388 57 S420 76 441 48 S482 30 520 38 L520 140 L0 140 Z" />
                    <path className="preview-chart-line" d="M0 102 C22 96 30 73 54 82 S89 104 111 82 S142 61 166 74 S198 92 222 62 S255 54 276 67 S309 89 331 61 S363 46 388 57 S420 76 441 48 S482 30 520 38" />
                  </svg>
                  <div className="preview-chart-labels"><span>09:00</span><span>12:00</span><span>15:00</span><span>18:00</span><span>21:00</span></div>
                </div>
              </section>

              <section className="preview-health-card">
                <div className="preview-card-heading"><div><span>CONNECTIONS</span><h4>Server status</h4></div><span className="preview-health-badge"><i /> Live</span></div>
                <div className="preview-health-ring"><div><strong>11</strong><span>online</span></div></div>
                <div className="preview-health-summary"><span><i className="preview-dot preview-dot-green" /> Healthy</span><strong>11</strong></div>
                <div className="preview-health-summary"><span><i className="preview-dot preview-dot-amber" /> Attention</span><strong>1</strong></div>
              </section>
            </div>

            <div className="preview-server-list">
              <div className="preview-server-list-heading"><span>RECENT CHECKS</span><span>STATUS</span></div>
              <div className="preview-server-row"><span className="preview-server-icon"><ServerIcon size={13} /></span><strong>production-api</strong><small>CPU 32% <i /> RAM 61%</small><span className="preview-server-status"><i /> Online</span></div>
              <div className="preview-server-row"><span className="preview-server-icon"><ServerIcon size={13} /></span><strong>database-primary</strong><small>CPU 47% <i /> RAM 72%</small><span className="preview-server-status"><i /> Online</span></div>
            </div>
          </div>
        </div>

        <div className="preview-feature-strip">
          <span><ShieldCheck size={15} /> SSH monitoring</span>
          <i />
          <span><Activity size={15} /> Resource reports</span>
          <i />
          <span><Bell size={15} /> SMS alerts</span>
        </div>
      </div>
    </aside>
  )
}
