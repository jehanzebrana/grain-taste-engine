"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/discover", label: "Discover" },
  { href: "/profile", label: "Profile" },
  { href: "/explore", label: "Explore" },
  { href: "/lab", label: "Lab" },
];

export function SiteHeader() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-paper/90 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-8">
        <Link href="/" className="display text-[1.6rem] italic leading-none" aria-label="Grain, home">
          Grain
        </Link>
        <nav aria-label="Primary">
          <ul className="flex items-center gap-4 sm:gap-8">
            {LINKS.map(({ href, label }) => {
              const active = pathname.startsWith(href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`relative py-2 text-[0.8125rem] tracking-wide transition-colors hover:text-ink ${
                      active ? "text-ink" : "text-ink-soft"
                    }`}
                  >
                    {label}
                    {active && <span aria-hidden className="absolute inset-x-0 -bottom-[11px] h-px bg-ink" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}
