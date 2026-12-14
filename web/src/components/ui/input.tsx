import * as React from "react"
import { cn } from "cn"

// Mellon (DESIGN.md › Components › Input): `background` fill, `input-border` border,
// 46px high, gold focus ring. variant="code": the room code style (`code` typography,
// tabular figures), e.g. "K7F-2QX".
function Input({
  className,
  type,
  variant = "default",
  ...props
}: React.ComponentProps<"input"> & { variant?: "default" | "code" }) {
  return (
    <input
      type={type}
      data-slot="input"
      data-variant={variant}
      className={cn(
        "data-[variant=code]:text-code data-[variant=code]:tabular-nums h-11.5 w-full min-w-0 rounded-md border border-input bg-background px-4 text-body text-foreground transition-colors duration-fast outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
        className
      )}
      {...props}
    />
  )
}

export { Input }
