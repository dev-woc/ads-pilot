"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function Header() {
  const pathname = usePathname();

  return (
    <header className="app-header">
      <Link href="/" className="app-logo">
        Ads Pilot
      </Link>
      <nav>
        <Link href="/" className={pathname === "/" ? "active" : undefined}>
          Dashboard
        </Link>
        <Link
          href="/formulate"
          className={pathname === "/formulate" ? "active" : undefined}
        >
          Campaign formulation
        </Link>
      </nav>
    </header>
  );
}