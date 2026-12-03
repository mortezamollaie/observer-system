export const DELIVERY_PAGE_SIZE = 10

export function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) {
    return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  }
  return 'The request could not be completed.'
}

export function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((item) => item >= 1 && item <= pageCount)
    .sort((first, second) => first - second)

  return pages.flatMap((item, index) => {
    const previous = pages[index - 1]
    return [...(previous && item - previous > 1 ? [`gap-${previous}-${item}`] : []), item]
  })
}

export function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-US')
}
