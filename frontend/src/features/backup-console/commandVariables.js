// Matches the backend: \{{ keeps the braces literal, so it never starts a variable.
const commandVariablePattern = /(?<!\\)\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g

export function commandVariableNames(commandText = '') {
  const names = []
  const seen = new Set()
  for (const match of commandText.matchAll(commandVariablePattern)) {
    if (!seen.has(match[1])) {
      names.push(match[1])
      seen.add(match[1])
    }
  }
  return names
}

export function projectVariableNames(commands = []) {
  const names = []
  const seen = new Set()
  for (const command of commands) {
    for (const name of commandVariableNames(command.command_text)) {
      if (!seen.has(name)) {
        names.push(name)
        seen.add(name)
      }
    }
  }
  return names
}
