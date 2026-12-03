import { useEffect } from 'react'

function headerLabels(table) {
  const rows = table.tHead?.rows
  if (!rows?.length) return null
  const labels = []
  for (const cell of rows[rows.length - 1].cells) {
    const text = cell.textContent.trim()
    for (let index = 0; index < cell.colSpan; index += 1) labels.push(text)
  }
  return labels
}

function labelTable(table) {
  const labels = headerLabels(table)
  if (!labels) return
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      let column = 0
      for (const cell of row.cells) {
        // Respect labels written by the page itself; only manage our own.
        if (!cell.hasAttribute('data-label') || cell.hasAttribute('data-auto-label')) {
          const label = cell.colSpan > 1 ? '' : labels[column] || ''
          if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label)
          cell.setAttribute('data-auto-label', '')
        }
        column += cell.colSpan
      }
    }
  }
}

/**
 * Copy each table's column headings onto its cells as data-label so the mobile
 * stylesheet can render rows as labelled cards without per-page markup.
 */
export default function useResponsiveTableLabels(rootRef) {
  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    let frame = 0
    const update = () => {
      frame = 0
      root.querySelectorAll('table').forEach(labelTable)
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    const observer = new MutationObserver(schedule)
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [rootRef])
}
