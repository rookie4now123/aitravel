import * as React from 'react'

import { cn } from '@/lib/utils'

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<'textarea'>
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        'flex min-h-[88px] w-full rounded-lg border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] px-3.5 py-2.5 text-sm text-[var(--miro-ink)] transition-colors placeholder:text-[var(--miro-muted)] focus-visible:outline-none focus-visible:border-2 focus-visible:border-[var(--miro-blue)] disabled:cursor-not-allowed disabled:bg-[var(--miro-surface)] disabled:opacity-60',
        className,
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = 'Textarea'

export { Textarea }
