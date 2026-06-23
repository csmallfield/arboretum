import { useState, useRef, useCallback, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTooltipStore } from '@/store/tooltipStore'
import styles from './Tooltip.module.css'

/*
 * Tooltip — explanatory hover help. Wraps a trigger element in an inline-flex
 * span (so it measures correctly) and renders the bubble in a body-level portal
 * so panel `overflow: auto` never clips it. Respects the global tooltipStore
 * toggle; when off it renders the child untouched. Placement defaults to top,
 * flips below if there's no room above, and clamps horizontally to the viewport.
 */

type Placement = 'top' | 'bottom' | 'left' | 'right'

interface TooltipProps {
  text: string
  placement?: Placement
  delay?: number
  children: React.ReactNode
  className?: string
}

const MARGIN = 8

export function Tooltip({ text, placement = 'top', delay = 350, children, className }: TooltipProps) {
  const enabled = useTooltipStore(s => s.enabled)
  const triggerRef = useRef<HTMLSpanElement>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<{ left: number; top: number; place: Placement }>(
    { left: 0, top: 0, place: placement })

  const show = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(true), delay)
  }, [delay])

  const hide = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current)
    setOpen(false)
  }, [])

  // position once visible, then clamp to the viewport
  useLayoutEffect(() => {
    if (!open) return
    const t = triggerRef.current?.getBoundingClientRect()
    const b = bubbleRef.current?.getBoundingClientRect()
    if (!t || !b) return
    const vw = window.innerWidth, vh = window.innerHeight
    let place: Placement = placement
    let left = 0, top = 0

    if (placement === 'left' || placement === 'right') {
      top = t.top + t.height / 2 - b.height / 2
      if (placement === 'left') {
        left = t.left - b.width - MARGIN
        if (left < MARGIN) place = 'top'
      } else {
        left = t.right + MARGIN
        if (left + b.width > vw - MARGIN) place = 'top'
      }
    }

    if (place === 'top' || place === 'bottom') {
      left = t.left + t.width / 2 - b.width / 2
      const above = t.top - b.height - MARGIN
      if (placement === 'bottom' || above < MARGIN) { top = t.bottom + MARGIN; place = 'bottom' }
      else { top = above; place = 'top' }
    }

    left = Math.max(MARGIN, Math.min(left, vw - b.width - MARGIN))
    top = Math.max(MARGIN, Math.min(top, vh - b.height - MARGIN))
    setCoords({ left, top, place })
  }, [open, placement, text])

  if (!enabled) return <>{children}</>

  return (
    <span
      ref={triggerRef}
      className={`${styles.trigger} ${className ?? ''}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {open && createPortal(
        <div
          ref={bubbleRef}
          role="tooltip"
          className={styles.bubble}
          data-place={coords.place}
          style={{ left: coords.left, top: coords.top }}
        >
          {text}
        </div>,
        document.body,
      )}
    </span>
  )
}
