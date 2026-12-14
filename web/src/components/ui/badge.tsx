import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Mellon (DESIGN.md › Components › Badge):
//   chip          platform chip, filled (`surface-raised`)
//   chip-outline  platform chip, outlined
//   status        sync pill ("Synchronisé"): `surface-raised` background, `silver` text
//   code          the room code in the room header
const badgeVariants = cva(
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full border border-transparent whitespace-nowrap transition-colors duration-fast focus-visible:ring-3 focus-visible:ring-ring/60 [&>svg]:pointer-events-none [&>svg]:size-3.5",
  {
    variants: {
      variant: {
        default: "bg-primary px-2.5 py-0.5 text-caption font-medium text-primary-foreground",
        chip: "bg-surface-raised px-3.5 py-2 text-body-sm text-foreground",
        "chip-outline": "border-input px-3.5 py-2 text-body-sm text-muted-foreground",
        status: "bg-surface-raised px-3.5 py-1.5 text-body-sm text-silver",
        destructive: "bg-destructive/15 px-3.5 py-1.5 text-body-sm text-destructive",
        // The room code in the header ("K7F-2QX"): `code` style, tabular figures.
        code: "rounded-sm bg-surface-raised px-3 py-2 text-code text-muted-foreground tabular-nums",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
