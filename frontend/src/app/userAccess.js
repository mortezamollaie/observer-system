export function initialsFor(user) {
  const name = user.full_name?.trim()
  if (name) {
    return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
  }
  return user.email?.slice(0, 2).toUpperCase() || 'OB'
}

export function landingPath(user) {
  if (user?.is_admin) return '/dashboard'
  if (hasFeaturePermission(user, 'commands')) return '/commands'
  if (hasFeaturePermission(user, 'deployments')) return '/auto-deploy'
  if (hasFeaturePermission(user, 'containers')) return '/containers'
  return '/dashboard'
}

export function hasFeaturePermission(user, feature) {
  const selected = user?.feature_permissions?.[feature]
  return Boolean(user?.is_admin || selected === true || (Array.isArray(selected) && selected.length > 0))
}

