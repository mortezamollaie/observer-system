import { ArrowRight, Box, Network, Server, Workflow } from 'lucide-react'
import './InstallerPage.css'

const INSTALLERS = [
  {
    id: 'dns',
    title: 'DNS Changer',
    category: 'Networking',
    description: "Configure a server's DNS resolvers so it can find external services and package sources.",
    icon: Network,
  },
  {
    id: 'nginx',
    title: 'Nginx Installer',
    category: 'Web server',
    description: 'Install Nginx to host sites or route requests to applications running on the server.',
    icon: Server,
  },
  {
    id: 'docker',
    title: 'Docker Installer',
    category: 'Containers',
    description: 'Install Docker Engine to run applications as containers on this server.',
    icon: Box,
  },
  {
    id: 'docker-swarm',
    title: 'Docker Swarm Installer',
    category: 'Containers',
    description: 'Initialize a Docker server as a Swarm manager for clustered container workloads.',
    icon: Workflow,
  },
]

export default function InstallerPage({ onNavigate }) {
  return (
    <div className="command-center installer-page">
      <header className="page-heading installer-page-heading">
        <div>
          <h1>Installer</h1>
          <p>Prepare common services and network settings during initial server setup.</p>
        </div>
      </header>

      <section className="installer-grid" aria-label="Server setup tools">
        {INSTALLERS.map(({ id, title, category, description, icon: Icon }) => (
          <article className="installer-card" key={id}>
            <div className="installer-card-top">
              <span className={`installer-card-icon installer-card-icon-${id}`} aria-hidden="true">
                <Icon size={19} strokeWidth={1.8} />
              </span>
              <span className="installer-card-category">{category}</span>
            </div>
            <div className="installer-card-copy">
              <h2>{title}</h2>
              <p>{description}</p>
            </div>
            <footer className="installer-card-footer">
              <span>{id === 'dns' ? 'Configure DNS resolvers' : id === 'docker' ? 'Engine and Compose setup' : id === 'docker-swarm' ? 'Initialize Swarm mode' : id === 'nginx' ? 'Install and verify Nginx' : 'Setup workflow coming soon'}</span>
              {id === 'dns' || id === 'docker' || id === 'docker-swarm' || id === 'nginx' ? (
                <button className="installer-install-button installer-open-button" type="button" onClick={() => onNavigate(`/installer/${id}`)}>
                  Configure <ArrowRight size={14} aria-hidden="true" />
                </button>
              ) : (
                <button className="installer-install-button" type="button" disabled title="This installer is not available yet">
                  Install
                </button>
              )}
            </footer>
          </article>
        ))}
      </section>
    </div>
  )
}
