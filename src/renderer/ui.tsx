import { tr } from './i18n.ts'
import { X } from 'lucide-react'
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

/** Cubix logo: a solid cube with three lit faces. */
export function Logo({ size = 24 }: { size?: number }): ReactNode {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="cT" x1="12" y1="8" x2="52" y2="30" gradientUnits="userSpaceOnUse"><stop stopColor="#a5f5e4" /><stop offset="1" stopColor="#35cfc0" /></linearGradient>
        <linearGradient id="cL" x1="8" y1="20" x2="32" y2="60" gradientUnits="userSpaceOnUse"><stop stopColor="#1c9fb0" /><stop offset="1" stopColor="#12578a" /></linearGradient>
        <linearGradient id="cR" x1="56" y1="18" x2="34" y2="60" gradientUnits="userSpaceOnUse"><stop stopColor="#2b5bb5" /><stop offset="1" stopColor="#1b2a68" /></linearGradient>
      </defs>
      <path d="M32 4 56 17.5 32 31 8 17.5Z" fill="url(#cT)" /><path d="M8 17.5 32 31V60L8 46.5Z" fill="url(#cL)" /><path d="M56 17.5 32 31V60L56 46.5Z" fill="url(#cR)" />
      <path d="M32 11.5 43 17.6 32 23.7 21 17.6Z" fill="#0d3f55" opacity=".5" /><path d="M8 17.5 32 31 56 17.5M32 31V60" fill="none" stroke="#dffcf6" strokeOpacity=".55" strokeWidth="1" />
    </svg>
  )
}
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { kind?: 'primary' | 'plain' | 'ghost' | 'danger'; icon?: ReactNode }
export const Button = ({ kind = 'plain', icon, children, className = '', ...p }: BtnProps): ReactNode => <button type="button" className={`btn ${kind} ${className}`} {...p}>{icon}{children}</button>
export const IconButton = ({ label, children, className = '', ...p }: BtnProps & { label: string }): ReactNode => <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...p}>{children}</button>
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): ReactNode => <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>
export const Toggle = ({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }): ReactNode => (
  <label className="toggle"><span><span className="field-label">{label}</span>{hint && <span className="hint">{hint}</span>}</span><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>
)
export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }): ReactNode {
  return <div className="segmented" role="radiogroup" aria-label={label}>{options.map((o) => <button type="button" key={o.value} role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>
}
export const Bar = ({ value, label }: { value: number; label?: string }): ReactNode => <div className="bar" role="progressbar" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, value * 100)}%` }} /></div>
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); onClose() }} onMouseDown={(e) => { if (e.target === ref.current) onClose() }}><div className="dialog-body"><header><h2>{title}</h2><IconButton label={tr('Close')} onClick={onClose}><X size={18} /></IconButton></header>{children}</div></dialog>
}
export const Page = ({ title, lead, actions, children }: { title: string; lead?: string; actions?: ReactNode; children: ReactNode }): ReactNode => <div className="page"><header className="page-head"><div><h1>{title}</h1>{lead && <p>{lead}</p>}</div>{actions}</header>{children}</div>
