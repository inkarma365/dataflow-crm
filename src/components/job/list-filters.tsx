import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type FilterOption = { href: string; label: string; active: boolean; count?: number; dot?: string };

/** Linkable filter chips (horizontal scroll on phones). */
export function FilterChips({ label, options }: { label: string; options: FilterOption[] }) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <ul className="flex w-max gap-1.5 md:w-auto md:flex-wrap">
        {options.map((o) => (
          <li key={o.href}>
            <Link
              href={o.href}
              scroll={false}
              aria-current={o.active ? "page" : undefined}
              className={cn(
                "inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors md:h-8",
                o.active ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
              )}
            >
              {o.dot && <span className={cn("size-2 rounded-full", o.dot)} aria-hidden />}
              {o.label}
              {o.count !== undefined && (
                <span className={cn("tabular-nums", o.active ? "text-background/70" : "text-muted-foreground")}>{o.count}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Compact dropdown filter whose items are links (keeps the filter in the URL). */
export function FilterMenu({ label, options }: { label: string; options: FilterOption[] }) {
  const current = options.find((o) => o.active) ?? options[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-11 gap-1 md:h-8" aria-label={`${label}: ${current.label}`}>
          <span className="text-muted-foreground">{label}:</span>
          {current.label}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        {options.map((o) => (
          <DropdownMenuItem key={o.href} asChild className="min-h-11 md:min-h-8">
            <Link href={o.href} scroll={false}>
              <Check className={cn(o.active ? "opacity-100" : "opacity-0")} aria-hidden />
              {o.label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
