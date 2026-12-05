import * as React from 'react'

import { cn } from '@/lib/utils'

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          'flex h-11 w-full rounded-lg border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] px-3.5 py-2 text-sm text-[var(--miro-ink)] transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-[var(--miro-ink)] placeholder:text-[var(--miro-muted)] focus-visible:outline-none focus-visible:border-2 focus-visible:border-[var(--miro-blue)] disabled:cursor-not-allowed disabled:bg-[var(--miro-surface)] disabled:opacity-60',
          className,
        )}
        ref={ref}
        {...props}
      />
    )
  },
)
Input.displayName = 'Input'

export { Input }
