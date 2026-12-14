"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Toggle as TogglePrimitive } from "radix-ui"

// Mellon: `segmented` is the segment of the "Moi seul" / "Tout le monde" control
// (DESIGN.md › Components › ToggleGroup): rounded.sm, active segment on `input-border`.
const toggleVariants = cva(
  "group/toggle inline-flex cursor-pointer items-center justify-center gap-1.5 text-label whitespace-nowrap transition-colors duration-fast outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "rounded-md bg-transparent hover:bg-surface-raised aria-pressed:bg-surface-raised data-[state=on]:bg-surface-raised",
        outline: "rounded-md border border-input bg-transparent hover:bg-surface-raised data-[state=on]:bg-surface-raised",
        segmented: "flex-1 rounded-sm text-muted-foreground hover:text-foreground data-[state=on]:bg-input data-[state=on]:font-semibold data-[state=on]:text-foreground",
      },
      size: {
        default: "h-11 min-w-11 px-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
