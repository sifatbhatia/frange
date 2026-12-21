import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import launch from '../../lynx/assets/brand/Interfrange - Launch.svg'
import lockup from '../../../brand/lockup-horizontal.svg'

const paths = {
  panel: 'M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6A1.5 1.5 0 0 1 4 4.5ZM15.5 5v14M5 12h7m-3-3 3 3-3 3',
  pencil: 'm3 21 1.2-5L17 3.2a2.7 2.7 0 0 1 3.8 3.8L8 19.8 3 21ZM14.5 5.7l3.8 3.8',
  search: 'M17.2 10.2a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15.2 15.2l5.6 5.6',
  select: 'm2 5 1.7 1.7L7 3m3 2h11M2 12l1.7 1.7 3.3-3.6m3 2h11M2 19l1.7 1.7L7 17m3 2h11',
  activity: 'M1 12h5l3-9 6 18 3-9h5',
  clock: 'M21 13.5a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9 1.5h6m-3 6v6m6.4-6.4 2.1-2.2',
  settings: 'M9.6 2h4.8l.6 2.6 2.2 1.3 2.6-.7 2.3 4.1-1.9 1.9v2.1l1.9 1.9-2.3 4-2.6-.7-2.2 1.3-.6 2.4H9.6L9 19.8l-2.2-1.3-2.6.7-2.3-4 1.9-1.9v-2.1L1.9 9.3l2.3-4.1 2.6.7L9 4.6 9.6 2ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  copy: 'M10 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 7H4a1 1 0 0 0-1 1v11a2 2 0 0 0 2 2h10a1 1 0 0 0 1-1',
  clip: 'M7.5 12 15 4.5a4.25 4.25 0 1 1 6 6L11 20.5a5.65 5.65 0 0 1-8-8L13.2 2.3M8 15.5l8-8a1.6 1.6 0 1 1 2.3 2.3L10.6 17.5',
  send: 'M3 3.5 21.5 12 3 20.5 6 12 3 3.5ZM6 12h9',
  stop: 'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  close: 'm5 5 14 14M19 5 5 19',
  check: 'm3 12 6 6L21 6',
  plus: 'M5 12h14M12 5v14',
  terminal: 'm4 5 7 7-7 7m9 0h8',
  refresh: 'M20.4 8a9 9 0 1 0 .4 7M21 3v6h-6',
  bin: 'M3 6h18M9 6V3h6v3M5 6l1.5 15h11L19 6m-9 4v7m4-7v7',
  fusion: 'M3 6h4c4 0 6 12 10 12h4m-3-3 3 3-3 3M3 18h4c4 0 6-12 10-12h4m-3-3 3 3-3 3',
}

export function Icon({ name, size = 17, className }: { name: keyof typeof paths; size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d={paths[name]} />
  </svg>
}

export function Lockup({ animate = false }: { animate?: boolean }) {
  return <picture className="lockup">
    {animate && <source media="(prefers-reduced-motion: no-preference)" srcSet={launch} />}
    <img src={lockup} alt="Interfrange" />
  </picture>
}

export function Dropdown(props: ComponentProps<'select'>) {
  return <span className="dropdown">
    <select {...props} />
    <Icon name="down" size={16} className="dropdown-arrow" />
  </span>
}

interface DialogProps {
  title: string
  children: ReactNode
  close: () => void
  busy?: boolean
  className?: string
  alert?: boolean
}

export function Dialog({ title, close, busy, className = '', alert, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} role={alert ? 'alertdialog' : 'dialog'} className={`sheet ${className}`}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClick={event => {
      if (busy || event.target !== event.currentTarget) return
      const box = event.currentTarget.getBoundingClientRect()
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close()
    }}>
    <header><h2>{title}</h2>
      <button className="icon-btn" aria-label="Close" disabled={busy} onClick={close}><Icon name="close" /></button>
    </header>
    {children}
  </dialog>
}

export function SidebarButton({ open }: { open: () => void }) {
  return <button className="menu-btn icon-btn" aria-label="Open sidebar" title="Open sidebar" onClick={open}><Icon name="panel" size={18} /></button>
}
