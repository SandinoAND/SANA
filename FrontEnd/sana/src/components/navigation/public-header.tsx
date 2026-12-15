"use client";

import { useEffect, useRef, useState } from "react";
import Image from "@/components/ui/loading-image";
import Link from "next/link";
import { Heart, LogOut, Menu, X } from "lucide-react";
import { useUser } from "@auth0/nextjs-auth0/client";
import { PUBLIC_NAV } from "@/content/navigation";
import UserAvatar from "@/components/ui/user-avatar";

/**
 * Public header component for the public website (no authentication required).
 * @returns The public header.
 */
export default function PublicHeader() {
  const [isOpen, setIsOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const { user } = useUser();

  useEffect(() => {
    if (!isAccountMenuOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !accountMenuRef.current?.contains(event.target)
      ) {
        setIsAccountMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setIsAccountMenuOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAccountMenuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b-[6px] border-primary bg-accent">
      <div className="flex items-center justify-between gap-2 px-[5%] py-3 lg:px-[6%]">
        <Link href="/" className="flex rounded-2xl bg-white px-4 py-2 lg:px-5">
          <Image
            src={PUBLIC_NAV.logo.src}
            alt={PUBLIC_NAV.logo.alt}
            width={400}
            height={92}
            priority
            sizes="(max-width: 640px) 156px, 200px"
            className="h-auto w-[min(43vw,156px)] lg:w-[200px]"
          />
        </Link>

        <div className="flex items-center gap-3 lg:gap-6 lg:rounded-full lg:bg-white lg:py-1.5 lg:pr-1.5 lg:pl-7">
          <nav className="hidden items-center gap-6 lg:flex">
            {PUBLIC_NAV.links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="whitespace-nowrap text-xs font-bold uppercase tracking-wider text-navy transition underline-offset-4 hover:underline"
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2 lg:gap-6">
            {user ? (
              <div ref={accountMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setIsAccountMenuOpen((open) => !open)}
                  aria-label="Abrir menú de cuenta"
                  aria-haspopup="true"
                  aria-controls="public-account-menu"
                  aria-expanded={isAccountMenuOpen}
                  className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-navy before:absolute before:content-[''] before:-inset-1.5 min-[380px]:h-9 min-[380px]:w-9 text-sm font-semibold text-white shadow-sm transition hover:ring-2 hover:ring-white/60"
                >
                  <UserAvatar
                    fullName={user.name ?? user.email ?? "Usuario"}
                    className="h-full w-full"
                  />
                </button>

                {isAccountMenuOpen && (
                  <nav
                    id="public-account-menu"
                    aria-label="Opciones de cuenta"
                    className="absolute right-0 top-full z-50 mt-2 w-52 overflow-hidden rounded-xl border border-border bg-surface py-1 text-text shadow-lg"
                  >
                    <Link
                      href="/panel"
                      onClick={() => setIsAccountMenuOpen(false)}
                      className="block px-4 py-3 text-sm font-medium transition hover:bg-surface-muted"
                    >
                      Mi espacio
                    </Link>
                    <a
                      href="/auth/logout"
                      className="flex items-center gap-2 border-t border-border px-4 py-3 text-sm font-medium transition hover:bg-surface-muted"
                    >
                      <LogOut size={16} aria-hidden />
                      Cerrar sesión
                    </a>
                  </nav>
                )}
              </div>
            ) : (
              <Link
                href={PUBLIC_NAV.loginHref}
                className="hidden border-l border-primary/40 pl-6 text-xs font-bold tracking-wider text-navy uppercase underline-offset-4 hover:underline lg:inline-flex"
              >
                {PUBLIC_NAV.login}
              </Link>
            )}

            <Link
              href="/donaciones"
              className="hidden items-center gap-2 rounded-full bg-navy px-5 py-3 text-xs font-bold tracking-wide whitespace-nowrap text-white uppercase transition hover:bg-navy/90 lg:inline-flex"
            >
              <Heart size={20} aria-hidden />
              {PUBLIC_NAV.donate}
            </Link>

            <button
              onClick={() => setIsOpen((current) => !current)}
              aria-label={isOpen ? "Cerrar menú" : "Abrir menú"}
              aria-expanded={isOpen}
              className="cursor-pointer rounded-full bg-white p-3 text-navy hover:bg-primary-soft lg:hidden"
            >
              {isOpen ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
            </button>
          </div>
        </div>
      </div>

      {isOpen && (
        <nav className="border-t border-navy/15 bg-white px-4 py-4 sm:px-6 lg:hidden">
          <ul className="flex flex-col gap-1">
            {PUBLIC_NAV.links.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setIsOpen(false)}
                  className="block rounded-xl px-3 py-3.5 text-xs font-bold uppercase tracking-wider text-navy transition hover:bg-primary-soft"
                >
                  {link.label}
                </Link>
              </li>
            ))}

            {!user && (
              <li className="mt-1 border-t border-navy/15 pt-2">
                <Link
                  href={PUBLIC_NAV.loginHref}
                  onClick={() => setIsOpen(false)}
                  className="block rounded-xl px-3 py-3.5 text-xs font-bold uppercase tracking-wider text-navy transition hover:bg-primary-soft"
                >
                  {PUBLIC_NAV.login}
                </Link>
              </li>
            )}

            <li className="mt-2">
              <Link
                href="/donaciones"
                onClick={() => setIsOpen(false)}
                className="flex items-center justify-center rounded-full bg-navy px-4 py-3.5 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-navy/90"
              >
                {PUBLIC_NAV.donate}
              </Link>
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}