import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'

export function PageContainer({
  narrow = false,
  children,
}: {
  narrow?: boolean
  children: ReactNode
}) {
  return (
    <main
      className={`mx-auto px-4 pt-6 pb-12 ${narrow ? 'max-w-[520px]' : 'max-w-[1080px]'}`}
    >
      {children}
    </main>
  )
}

export function Card({
  className = '',
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <section
      className={`mb-4 rounded-[14px] border border-slate-200 bg-white p-6 shadow-[0_4px_16px_rgba(15,23,42,0.06)] ${className}`}
    >
      {children}
    </section>
  )
}

type BadgeVariant = 'brand' | 'neutral' | 'success' | 'warning'

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  brand: 'bg-brand-soft text-brand',
  neutral: 'bg-slate-200 text-slate-900',
  success: 'bg-green-100 text-green-700',
  warning: 'bg-amber-500 text-white',
}

export function Badge({
  variant = 'brand',
  className = '',
  children,
}: {
  variant?: BadgeVariant
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  )
}

export function Alert({
  variant = 'info',
  children,
}: {
  variant?: 'error' | 'info'
  children: ReactNode
}) {
  const styles =
    variant === 'error'
      ? 'border-red-200 bg-red-50 text-red-700'
      : 'border-blue-200 bg-blue-50 text-blue-700'
  return (
    <p className={`my-2 rounded-[10px] border px-3.5 py-2.5 text-sm ${styles}`}>{children}</p>
  )
}

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'success'
  | 'danger'
  | 'dangerOutline'
  | 'text'
type ButtonSize = 'sm' | 'md' | 'lg'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-white border-transparent hover:bg-brand-hover',
  secondary: 'bg-slate-100 text-slate-900 border-slate-200 hover:bg-slate-200',
  success: 'bg-green-700 text-white border-transparent hover:bg-green-800',
  danger: 'bg-red-700 text-white border-transparent hover:bg-red-800',
  dangerOutline: 'bg-transparent text-red-700 border-red-200 hover:bg-red-50',
  text: 'bg-transparent text-slate-600 border-transparent hover:text-slate-900 hover:bg-slate-100',
}

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-[0.85rem]',
  md: 'px-4 py-2.5 text-[0.95rem]',
  lg: 'px-5 py-3 text-base',
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
}) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-[10px] border font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export const inputBaseClass =
  'w-full rounded-[10px] border border-slate-200 bg-white px-3.5 py-3 text-base text-slate-900 focus:outline-2 focus:outline-offset-1 focus:outline-brand'

export function Input({
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${inputBaseClass} ${className}`} {...props} />
}

export function FormField({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-900">
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal text-slate-600">{hint}</span>}
    </label>
  )
}
