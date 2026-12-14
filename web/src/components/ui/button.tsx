import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Mellon (DESIGN.md › Components › Button): `default` = solid gold (button-primary),
// `outline` = gold border and text (button-outline). Every size is at least 44px
// (touch-target), so the small shadcn sizes were removed.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent bg-clip-padding text-label whitespace-nowrap transition-colors duration-fast outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        outline: "border-primary bg-transparent text-primary hover:bg-primary/10",
        secondary: "bg-secondary text-secondary-foreground hover:bg-input",
        ghost: "text-foreground hover:bg-surface-raised",
        destructive: "bg-destructive/15 text-destructive hover:bg-destructive/25 focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
        // The room code in the room header ("K7F-2QX"), which copies the invite link.
        code: "rounded-sm bg-surface-raised text-code text-muted-foreground tabular-nums hover:bg-input hover:text-foreground",
      },
      size: {
        default: "h-12 gap-2 px-5",
        sm: "h-11 gap-1.5 px-4",
        icon: "size-11",
        "icon-lg": "size-12",
        // The player's round play/pause button (DESIGN.md › Player control bar).
        "icon-round": "size-11 rounded-full",
      },
    },
    // A link keeps the 44px touch target but no side padding, so its text lines up with
    // the page margin.
    compoundVariants: [{ variant: "link", className: "h-auto min-h-11 px-0" }],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
