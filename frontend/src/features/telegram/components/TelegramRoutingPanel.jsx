import { Check, CircleAlert } from 'lucide-react'
import CustomMultiSelect from '../../../components/ui/CustomMultiSelect.jsx'

function TelegramRoutingSection({
  title,
  items,
  emptyMessage,
  saveKey,
  busy,
  botOptions,
  onSave,
}) {
  return (
    <section className="telegram-route-section">
      <div className="telegram-route-heading">
        <h2>{title}</h2>
        <span>{items.length}</span>
        <button
          className="server-secondary-button telegram-small-button telegram-route-save"
          type="button"
          disabled={busy[`route-section:${saveKey}`] || !items.length}
          onClick={onSave}
        >
          <Check size={13} /> Save
        </button>
      </div>
      {items.length === 0
        ? <div className="telegram-inline-empty">{emptyMessage}</div>
        : (
          <div className="telegram-route-list">
            {items.map((item) => (
              <div className="telegram-route-row" key={item.key}>
                <div className="telegram-route-target">
                  <strong>{item.name}</strong>
                  <span>{item.detail}</span>
                </div>
                <div className="telegram-route-select">
                  <CustomMultiSelect
                    value={item.selected}
                    onChange={item.onChange}
                    options={botOptions}
                    placeholder="No notification"
                    ariaLabel={item.ariaLabel}
                    disabled={!botOptions.length}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
    </section>
  )
}

export default function TelegramRoutingPanel({
  routing,
  routeSelections,
  routeByTarget,
  botOptions,
  availableBotCount,
  busy,
  onChangeSelection,
  onSaveCategories,
  onSaveDeployments,
}) {
  const categoryItems = routing.command_categories.map((category) => {
    const key = `category:${category.id}`
    const selected = routeSelections[key] ?? [...new Set([
      ...(routeByTarget.get(`category_success:${category.id}`)?.bot_ids || []),
      ...(routeByTarget.get(`category_failure:${category.id}`)?.bot_ids || []),
    ])].map(String)

    return {
      key,
      name: category.name,
      detail: `${category.project_count} project${category.project_count === 1 ? '' : 's'}`,
      selected,
      ariaLabel: `Telegram bots for ${category.name} command notifications`,
      onChange: (value) => onChangeSelection(key, value),
    }
  })

  const deploymentItems = routing.deployments.map((deployment) => {
    const key = `deployment:${deployment.id}`
    const selected = routeSelections[key]
      ?? routeByTarget.get(key)?.bot_ids?.map(String)
      ?? []

    return {
      key,
      name: deployment.name,
      detail: `${deployment.branch} · ${deployment.trigger_event} · ${deployment.provider}`,
      selected,
      ariaLabel: `Telegram bots for ${deployment.name}`,
      onChange: (value) => onChangeSelection(key, value),
    }
  })

  return (
    <div className="telegram-routing-content">
      {availableBotCount === 0 && (
        <div className="telegram-inline-empty">
          <CircleAlert size={15} /> No approved recipients configured
        </div>
      )}
      <TelegramRoutingSection
        title="Command categories"
        items={categoryItems}
        emptyMessage="No command categories available"
        saveKey="categories"
        busy={busy}
        botOptions={botOptions}
        onSave={onSaveCategories}
      />
      <TelegramRoutingSection
        title="Deployment webhooks"
        items={deploymentItems}
        emptyMessage="No deployment webhooks available"
        saveKey="deployments"
        busy={busy}
        botOptions={botOptions}
        onSave={onSaveDeployments}
      />
    </div>
  )
}
