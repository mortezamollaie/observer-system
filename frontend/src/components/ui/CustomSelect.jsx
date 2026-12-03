import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

/** Reusable custom listbox with pointer, keyboard, and outside-click support. */
export default function CustomSelect({ value, onChange, options, placeholder = 'Select an option', ariaLabel = 'Select an option', disabled = false, className = '' }) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [placement, setPlacement] = useState({ opensUp: false, maxHeight: 270 })
  const rootRef = useRef(null)
  const listId = useId()
  const selected = options.find((option) => option.value === value)
  const enabledIndices = options.reduce((indices, option, index) => {
    if (!option.disabled) indices.push(index)
    return indices
  }, [])
  const selectedOptionIndex = options.findIndex((option) => option.value === value)
  const selectedIndex = enabledIndices.includes(selectedOptionIndex) ? selectedOptionIndex : (enabledIndices[0] ?? 0)
  const estimatedMenuHeight = Math.min(270, options.reduce((height, option) => height + (option.detail ? 52 : 38), 8))

  useLayoutEffect(() => {
    if (!open) return undefined
    const updatePlacement = () => {
      const root = rootRef.current
      if (!root) return
      const rect = root.getBoundingClientRect()
      const spaceAbove = Math.max(0, rect.top - 8)
      const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 8)
      const opensUp = spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow
      const maxHeight = Math.max(0, Math.min(270, (opensUp ? spaceAbove : spaceBelow) - 4))
      setPlacement((current) => current.opensUp === opensUp && current.maxHeight === maxHeight ? current : { opensUp, maxHeight })
    }
    updatePlacement()
    window.addEventListener('resize', updatePlacement)
    window.addEventListener('scroll', updatePlacement, true)
    return () => {
      window.removeEventListener('resize', updatePlacement)
      window.removeEventListener('scroll', updatePlacement, true)
    }
  }, [estimatedMenuHeight, open])

  useEffect(() => {
    if (!open) return undefined
    const closeOnOutsideClick = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [open])

  useEffect(() => {
    setOpen(false)
  }, [value])

  function selectOption(option, event = null) {
    // Prevent an enclosing <label> from forwarding the option click to the
    // trigger button, which would immediately reopen the listbox.
    event?.preventDefault()
    event?.stopPropagation()
    if (option.disabled) return
    setOpen(false)
    onChange(option.value)
  }

  function handleTriggerKeyDown(event) {
    if (disabled || enabledIndices.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setActiveIndex(selectedIndex)
        setOpen(true)
      } else {
        const currentEnabledPosition = Math.max(0, enabledIndices.indexOf(activeIndex))
        const direction = event.key === 'ArrowDown' ? 1 : -1
        const nextPosition = (currentEnabledPosition + direction + enabledIndices.length) % enabledIndices.length
        setActiveIndex(enabledIndices[nextPosition])
      }
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setActiveIndex(event.key === 'Home' ? enabledIndices[0] : enabledIndices[enabledIndices.length - 1])
      setOpen(true)
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault()
      if (options[activeIndex] && !options[activeIndex].disabled) selectOption(options[activeIndex])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    }
  }

  return <div className={`provider-picker${className ? ` ${className}` : ''}${open && placement.opensUp ? ' opens-up' : ''}`} ref={rootRef}>
    <button className="provider-trigger" type="button" aria-label={ariaLabel} aria-haspopup="listbox" aria-controls={listId} aria-expanded={open} aria-activedescendant={open ? `${listId}-option-${activeIndex}` : undefined} disabled={disabled || enabledIndices.length === 0} onKeyDown={handleTriggerKeyDown} onClick={() => { if (!open) setActiveIndex(selectedIndex); setOpen((current) => !current) }}>
      <span><strong>{selected?.label || placeholder}</strong>{selected?.detail && <small>{selected.detail}</small>}</span><ChevronDown size={17} />
    </button>
    {open && <div className="provider-options" style={{ maxHeight: `${placement.maxHeight}px` }} id={listId} role="listbox" aria-label={ariaLabel}>{options.map((option, index) => <div key={option.value} id={`${listId}-option-${index}`} role="option" aria-selected={option.value === value} aria-disabled={option.disabled || undefined} className={`${option.value === value ? 'selected' : ''}${activeIndex === index ? ' active' : ''}${option.disabled ? ' disabled' : ''}`} onMouseEnter={() => { if (!option.disabled) setActiveIndex(index) }} onClick={(event) => selectOption(option, event)}><span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>{option.value === value && <i />}</div>)}</div>}
  </div>
}
