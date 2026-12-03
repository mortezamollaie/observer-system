import { Plus, RefreshCw } from 'lucide-react'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import TelegramAllowedUsersDialog from './components/TelegramAllowedUsersDialog.jsx'
import TelegramBotDialog from './components/TelegramBotDialog.jsx'
import TelegramBotsPanel from './components/TelegramBotsPanel.jsx'
import TelegramDeliveryInfoDialog from './components/TelegramDeliveryInfoDialog.jsx'
import TelegramHistoryPanel from './components/TelegramHistoryPanel.jsx'
import TelegramRetryState from './components/TelegramRetryState.jsx'
import TelegramRoutingPanel from './components/TelegramRoutingPanel.jsx'
import useTelegramPage from './hooks/useTelegramPage.js'
import './TelegramPage.css'

export default function TelegramPage({ onSessionExpired }) {
  const {
    tab,
    setTab,
    bots,
    routing,
    deliveries,
    deliveryPageInfo,
    deliveryPage,
    setDeliveryPage,
    loading,
    loadFailed,
    retry,
    botModalOpen,
    setBotModalOpen,
    botName,
    setBotName,
    botToken,
    setBotToken,
    savingBot,
    busy,
    routeSelections,
    setRouteSelection,
    routeByTarget,
    botOptions,
    availableBotCount,
    pageCount,
    pageItems,
    firstItem,
    infoDelivery,
    allowedUsersBot,
    allowedUserCandidates,
    createBot,
    verifyBot,
    discoverChats,
    deleteBot,
    addDiscoveredChat,
    deleteChat,
    toggleChatApproval,
    testChat,
    saveCategoryRoutes,
    saveDeploymentRoutes,
    closeBotModal,
    setInfoDeliveryId,
    setAllowedUsersBotId,
    previousDeliveryPage,
    nextDeliveryPage,
  } = useTelegramPage(onSessionExpired)
  return (
    <div className="server-page-frame command-center telegram-page" data-no-translate lang="en" dir="ltr">
      <section className="page-heading telegram-heading">
        <div><h1>Telegram</h1></div>
        {tab === 'bots'
          ? <button className="server-primary-button" type="button" onClick={() => setBotModalOpen(true)}><Plus size={15} aria-hidden="true" /> Add bot</button>
          : <button className="server-secondary-button" type="button" onClick={() => retry()} disabled={loading}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>}
      </section>

      <nav className="telegram-tabs" aria-label="Telegram sections" role="tablist">
        {[
          ['bots', 'Bots & chats'],
          ['routing', 'Routing'],
          ['history', 'Message history'],
        ].map(([key, label]) => (
          <button
            className={`telegram-tab${tab === key ? ' is-active' : ''}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            key={key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      {loading
        ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading Telegram</LoadingState>
        : tab === 'bots'
          ? (
            <TelegramBotsPanel
              bots={bots}
              busy={busy}
              loadFailed={loadFailed}
              onRetry={() => retry()}
              onAddBot={() => setBotModalOpen(true)}
              onOpenAllowedUsers={setAllowedUsersBotId}
              onDiscoverChats={discoverChats}
              onVerify={verifyBot}
              onDelete={deleteBot}
            />
          )
          : tab === 'routing'
            ? loadFailed
              ? <div className="command-empty-state"><TelegramRetryState onRetry={retry} /></div>
              : (
                <TelegramRoutingPanel
                  routing={routing}
                  routeSelections={routeSelections}
                  routeByTarget={routeByTarget}
                  botOptions={botOptions}
                  availableBotCount={availableBotCount}
                  busy={busy}
                  onChangeSelection={(key, value) => setRouteSelection(key, value)}
                  onSaveCategories={saveCategoryRoutes}
                  onSaveDeployments={saveDeploymentRoutes}
                />
              )
            : (
              <TelegramHistoryPanel
                deliveries={deliveries}
                loadFailed={loadFailed}
                pageCount={pageCount}
                pageItems={pageItems}
                deliveryPage={deliveryPage}
                firstItem={firstItem}
                total={deliveryPageInfo.total}
                onRetry={() => retry()}
                onPreviousPage={previousDeliveryPage}
                onNextPage={nextDeliveryPage}
                onSelectPage={setDeliveryPage}
                onShowInfo={setInfoDeliveryId}
              />
            )}

      <TelegramBotDialog
        open={botModalOpen}
        saving={savingBot}
        name={botName}
        token={botToken}
        onNameChange={setBotName}
        onTokenChange={setBotToken}
        onClose={closeBotModal}
        onSubmit={createBot}
      />
      <TelegramDeliveryInfoDialog delivery={infoDelivery} onClose={() => setInfoDeliveryId(null)} />
      <TelegramAllowedUsersDialog
        bot={allowedUsersBot}
        candidates={allowedUserCandidates}
        busy={busy}
        onClose={() => setAllowedUsersBotId(null)}
        onToggleApproval={toggleChatApproval}
        onTest={testChat}
        onRemove={deleteChat}
        onAdd={addDiscoveredChat}
      />
    </div>
  )
}
