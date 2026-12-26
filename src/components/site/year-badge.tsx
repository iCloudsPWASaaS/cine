import { CalendarDays } from "lucide-react";
import { cn, yearOf } from "@/lib/utils";

interface YearBadgeProps {
  date?: string | null;
  variant?: "card" | "detail";
  className?: string;
}

export function YearBadge({
  date,
  variant = "card",
  className,
}: YearBadgeProps) {
  const year = yearOf(date) || "TBA";

  if (variant === "detail") {
    return (
      <span
        className={cn(
          "badge border-white/20 bg-white/10 text-white/80",
          className,
        )}
      >
        <CalendarDays size={12} />
        {year}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded border border-white/20 bg-black/60 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white/90",
        className,
      )}
    >
      {year}
    </span>
  );
}
