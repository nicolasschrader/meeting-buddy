import tile from '../../../../build/icons/128x128.png'
import { MARK, MARK_FIT } from '../../../shared/logo'

/** The Meeting Buddy mark. */
export function Logo({ size = 28, className = 'text-accent' }: { size?: number; className?: string }) {
  return (
    <svg data-testid="logo" role="img" aria-label="Meeting Buddy" width={size} height={size} viewBox="0 0 100 100" className={`shrink-0 ${className}`}>
      <path fill="currentColor" fillRule="evenodd" transform={MARK_FIT} d={MARK} />
    </svg>
  )
}

/** The mark with the Meeting Buddy wordmark next to it. Sized by its height. */
export function Wordmark({ height = 32 }: { height?: number }) {
  return (
    <span data-testid="wordmark" role="img" aria-label="Meeting Buddy" className="inline-flex items-center shrink-0 select-none" style={{ gap: Math.round(height * 0.32), height }}>
      <Logo size={height} />
      <span className="font-semibold tracking-tight text-[#1C1C1E] dark:text-[#F2F2F3] whitespace-nowrap" style={{ fontSize: Math.round(height * 0.72), lineHeight: 1 }}>
        Meeting Buddy
      </span>
    </span>
  )
}

/** The app tile used by the call prompt and its onboarding illustration. */
export function AppIcon({ className }: { className: string }) {
  return <picture className={className}>
    <source media="(prefers-color-scheme: dark)" srcSet="./prompt-icon-dark.png" />
    <img src={tile} alt="" className="size-full" />
  </picture>
}
