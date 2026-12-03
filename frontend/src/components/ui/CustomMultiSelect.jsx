import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

/** Custom multi-select that follows the shared provider picker styles. */
export default function CustomMultiSelect({
  value = [],
  onChange,
  options,
  placeholder = 'Select options',
  ariaLabel = 'Select options',
  disabled = false,
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef(null)
  const listId = useId()
  const selectedValues = Array.isArray(value) ? value : []
  const selectedOptions = options.filter((option) => selectedValues.includes(option.value))
  const selectedLabels = selectedOptions.map((option) => option.label)

  useEffect(() => {
    if (!open) return undefined
    const closeOnOutsideClick = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [open])

  function toggleOption(option, event = null) {
    const isSelected = selectedValues.includes(option.value)
    if (option.disabled && !isSelected) return
    event?.preventDefault()
    event?.stopPropagation()
    const nextValues = selectedValues.includes(option.value)
      ? selectedValues.filter((selectedValue) => selectedValue !== option.value)
      : [...selectedValues, option.value]
    onChange(nextValues)
    setOpen(false)
  }

  function handleTriggerKeyDown(event) {
    if (disabled || options.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setActiveIndex(0)
        setOpen(true)
      } else {
        setActiveIndex((index) => (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
      }
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setActiveIndex(event.key === 'Home' ? 0 : options.length - 1)
      setOpen(true)
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault()
      if (options[activeIndex]) toggleOption(options[activeIndex])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    }
  }

  const triggerLabel = selectedLabels.length === 0
    ? placeholder
    : selectedLabels.length <= 2
      ? selectedLabels.join(', ')
      : `${selectedLabels.length} bots selected`
  const detail = selectedLabels.length > 0 ? `${selectedLabels.length} selected` : ''

  return <div className="provider-picker provider-multiselect" ref={rootRef}>
    <button
      className="provider-trigger"
      type="button"
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-controls={listId}
      aria-expanded={open}
      aria-activedescendant={open ? `${listId}-option-${activeIndex}` : undefined}
      disabled={disabled || options.length === 0}
      onKeyDown={handleTriggerKeyDown}
      onClick={() => { if (!open) setActiveIndex(0); setOpen((current) => !current) }}
    >
      <span><strong>{triggerLabel}</strong>{detail && <small>{detail}</small>}</span>
      <ChevronDown size={17} />
    </button>
    {open && <div className="provider-options" id={listId} role="listbox" aria-label={ariaLabel} aria-multiselectable="true">
      {options.map((option, index) => {
        const selected = selectedValues.includes(option.value)
        return <div
          key={option.value}
          id={`${listId}-option-${index}`}
          role="option"
          aria-selected={selected}
          aria-disabled={(option.disabled && !selected) || undefined}
          className={`${selected ? 'selected' : ''}${activeIndex === index ? ' active' : ''}${option.disabled && !selected ? ' disabled' : ''}`}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={(event) => toggleOption(option, event)}
        >
          <span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
          {selected && <Check size={14} className="provider-multiselect-check" aria-hidden="true" />}
        </div>
      })}
    </div>}
  </div>
}
