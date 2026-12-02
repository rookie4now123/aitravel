import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva } from "class-variance-authority"
import type { VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[background-color,border-color,color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--miro-blue)] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:bg-[var(--miro-hairline)] disabled:text-[var(--miro-muted)] disabled:border-transparent [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer active:scale-[0.99]",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--miro-primary)] text-[var(--miro-on-primary)] hover:opacity-90 active:bg-[var(--miro-charcoal)]",
        blue:
          "bg-[var(--miro-blue)] text-white hover:bg-[var(--miro-blue-450)] active:bg-[var(--miro-blue-pressed)]",
        yellow:
          "bg-[var(--miro-yellow)] text-[#1c1c1e] hover:bg-[var(--miro-yellow-deep)]",
        destructive:
          "bg-[var(--miro-red-bg)] text-[var(--miro-red-ink)] border border-[var(--miro-red-border)] hover:opacity-90",
        outline:
          "border border-[var(--miro-hairline-strong)] bg-transparent text-[var(--miro-ink)] hover:bg-[var(--miro-surface)]",
        secondary:
          "bg-[var(--miro-surface)] text-[var(--miro-ink)] border border-[var(--miro-hairline)] hover:bg-[var(--miro-hairline-soft)]",
        ghost:
          "rounded-lg bg-transparent text-[var(--miro-ink)] hover:bg-[var(--miro-surface)]",
        link:
          "rounded-none px-0 text-[var(--miro-blue)] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-11 px-6 py-2.5",
        sm: "h-9 px-4 text-xs",
        lg: "h-12 px-7 text-base",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
