import { cn } from "@/lib/utils";

/** Cantoneiras de HUD nos quatro cantos — a moldura "de instrumento" dos painéis. */
export function Frame({
  className,
  tone = "border-primary",
  size = "h-3 w-3",
}: {
  className?: string;
  tone?: string;
  size?: string;
}) {
  const base = cn("absolute border-current", tone, size);
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-0", className)}>
      <span className={cn(base, "left-0 top-0 border-l-2 border-t-2")} />
      <span className={cn(base, "right-0 top-0 border-r-2 border-t-2")} />
      <span className={cn(base, "bottom-0 left-0 border-b-2 border-l-2")} />
      <span className={cn(base, "bottom-0 right-0 border-b-2 border-r-2")} />
    </span>
  );
}
