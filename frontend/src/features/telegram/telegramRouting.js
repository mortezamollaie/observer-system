export function createRouteMap(routes = []) {
  return new Map(routes.map((route) => [`${route.target_type}:${route.target_id}`, route]))
}

export function createRouteSelections(routing) {
  const routesByTarget = createRouteMap(routing.routes || [])
  const selections = {}

  for (const category of routing.command_categories || []) {
    const sharedBotIds = new Set([
      ...(routesByTarget.get(`category_success:${category.id}`)?.bot_ids || []),
      ...(routesByTarget.get(`category_failure:${category.id}`)?.bot_ids || []),
    ])
    selections[`category:${category.id}`] = [...sharedBotIds].map(String)
  }

  for (const deployment of routing.deployments || []) {
    selections[`deployment:${deployment.id}`] = (
      routesByTarget.get(`deployment:${deployment.id}`)?.bot_ids || []
    ).map(String)
  }

  return selections
}

export function createBotOptions(bots = []) {
  return bots.map((bot) => ({
    value: String(bot.id),
    label: bot.name,
    detail: bot.approved_chat_count > 0
      ? `${bot.approved_chat_count} approved recipient${bot.approved_chat_count === 1 ? '' : 's'}${bot.username ? ` · @${bot.username}` : ''}${bot.is_active ? '' : ' · Inactive'}`
      : `No approved recipients${bot.username ? ` · @${bot.username}` : ''}${bot.is_active ? '' : ' · Inactive'}`,
    disabled: !bot.is_active || bot.approved_chat_count === 0,
  }))
}

export function createCategoryRouteTargets(categories, routeSelections, routeByTarget) {
  return categories.flatMap((category) => {
    const key = `category:${category.id}`
    const botIds = routeSelections[key] ?? [...new Set([
      ...(routeByTarget.get(`category_success:${category.id}`)?.bot_ids || []),
      ...(routeByTarget.get(`category_failure:${category.id}`)?.bot_ids || []),
    ])].map(String)

    return ['category_success', 'category_failure'].map((targetType) => ({
      targetType,
      targetId: category.id,
      botIds,
    }))
  })
}

export function createDeploymentRouteTargets(deployments, routeSelections, routeByTarget) {
  return deployments.map((deployment) => ({
    targetType: 'deployment',
    targetId: deployment.id,
    botIds: routeSelections[`deployment:${deployment.id}`]
      ?? routeByTarget.get(`deployment:${deployment.id}`)?.bot_ids?.map(String)
      ?? [],
  }))
}
