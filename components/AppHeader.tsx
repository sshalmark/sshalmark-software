"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ALL_SUBMENU_ITEMS, NAVIGATION_MENU } from "@/lib/navigation";
import {
  ArrowRightIcon,
  BrandMark,
  CategoryIcon,
  CloseIcon,
  MenuHamburgerIcon,
  SearchIcon,
  SubMenuIcon,
} from "@/components/Icons";

export function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const searchInputRef = useRef<HTMLInputElement>(null);

  const closeAllMenus = () => {
    setMobileOpen(false);
    setSearchOpen(false);
  };

  const toggleSearchModal = (nextOpen?: boolean) => {
    setMobileOpen(false);
    setSearchOpen((prev) => {
      const target = typeof nextOpen === "boolean" ? nextOpen : !prev;
      if (target) setSearchQuery("");
      return target;
    });
  };

  useEffect(() => {
    const handlePopState = () => {
      setMobileOpen(false);
      setSearchOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
        setSearchOpen(false);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMobileOpen(false);
        setSearchOpen((prev) => {
          const next = !prev;
          if (next) setSearchQuery("");
          return next;
        });
      }
    };

    window.addEventListener("popstate", handlePopState);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return () => clearTimeout(timer);
    }
  }, [searchOpen]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ALL_SUBMENU_ITEMS;
    return ALL_SUBMENU_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.categoryLabel.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  return (
    <>
      <header className="sticky top-0 z-40 h-12 w-full border-b border-[#e6e8eb] bg-white print:hidden">
        <div className="mx-auto flex h-full w-full items-center justify-between px-4">
          {/* Left: Only SS Halmark name */}
          <Link
            href="/"
            onClick={closeAllMenus}
            className="flex items-center gap-2 rounded-md py-1 pr-1 text-[13.5px] font-medium tracking-[-0.01em] text-[#171717] transition-opacity hover:opacity-85"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5]">
              <BrandMark className="h-3.5 w-3.5" />
            </span>
            <span>SS Halmark</span>
          </Link>

          {/* Right: Quick Search pill + Minimal Avatar + Mobile trigger */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => toggleSearchModal(true)}
              className="hidden h-7 cursor-pointer items-center gap-5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 text-[12px] font-normal text-[#71717a] transition-colors hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717] sm:flex"
            >
              <span className="flex items-center gap-1.5">
                <SearchIcon className="h-3.5 w-3.5 text-[#8b8d94]" />
                <span>Search...</span>
              </span>
              <kbd className="rounded border border-[#e4e4e7] bg-white px-1.5 py-0.5 font-sans text-[10.5px] font-normal leading-none text-[#71717a]">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => toggleSearchModal(true)}
              aria-label="Search modules"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#71717a] hover:text-[#171717] sm:hidden"
            >
              <SearchIcon className="h-3.5 w-3.5" />
            </button>

            <Link
              href="/utilities/user-accounts"
              title="User Accounts"
              onClick={closeAllMenus}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-[#e4e4e7] bg-[#f4f4f5] text-[11px] font-medium text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:text-[#171717]"
            >
              SS
            </Link>

            <button
              type="button"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              onClick={() => setMobileOpen((prev) => !prev)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#e4e4e7] bg-white text-[#52525b] hover:text-[#171717] md:hidden"
            >
              {mobileOpen ? (
                <CloseIcon className="h-4 w-4" />
              ) : (
                <MenuHamburgerIcon className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="max-h-[calc(100vh-48px)] overflow-y-auto border-b border-[#e6e8eb] bg-white px-4 py-3 shadow-md md:hidden">
            <div className="space-y-4">
              {NAVIGATION_MENU.map((category) => (
                <div key={category.id}>
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.04em] text-[#8b8d94]">
                    <CategoryIcon id={category.id} className="h-3.5 w-3.5" />
                    <span>{category.label}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {category.items.map((item) => {
                      const isCurrent = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={closeAllMenus}
                          className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] ${
                            isCurrent
                              ? "bg-[#ecfdf5] font-medium text-[#047857]"
                              : "text-[#27272a] hover:bg-[#f5f6f8]"
                          }`}
                        >
                          <SubMenuIcon
                            name={item.icon}
                            className="h-3.5 w-3.5 text-[#6b7280]"
                          />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Quick Search Modal (Ctrl+K) */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[12vh] backdrop-blur-[1px]"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-lg border border-[#e4e4e7] bg-white shadow-[0_20px_48px_-12px_rgba(0,0,0,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-[#e6e8eb] px-3.5 py-2.5">
              <SearchIcon className="h-4 w-4 text-[#8b8d94]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filteredItems.length > 0) {
                    router.push(filteredItems[0].href);
                    setSearchOpen(false);
                  }
                }}
                placeholder="Jump to module (e.g. Product Master, City Master, HUID Token)..."
                className="w-full bg-transparent text-[13px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded border border-[#e4e4e7] px-1.5 py-0.5 text-[10.5px] font-normal text-[#71717a] hover:text-[#171717]"
              >
                Esc
              </button>
            </div>

            <div className="max-h-[340px] overflow-y-auto p-1.5">
              {filteredItems.length === 0 ? (
                <div className="px-3 py-8 text-center text-[12.5px] text-[#8b8d94]">
                  No modules match &ldquo;{searchQuery}&rdquo;
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isCurrent = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setSearchOpen(false)}
                      className={`group flex items-center justify-between rounded-md px-2.5 py-2 text-[12.5px] transition-colors ${
                        isCurrent
                          ? "bg-[#ecfdf5] text-[#047857]"
                          : "text-[#27272a] hover:bg-[#f5f6f8]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#eceef0] bg-[#fafafa] text-[#6b7280] group-hover:text-[#18a957]">
                          <SubMenuIcon name={item.icon} className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate font-medium">{item.label}</span>
                      </span>
                      <span className="ml-3 flex shrink-0 items-center gap-2">
                        <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-1.5 py-0.5 text-[11px] font-normal text-[#71717a]">
                          {item.categoryLabel}
                        </span>
                        <ArrowRightIcon className="h-3 w-3 text-[#9ca3af] opacity-0 group-hover:opacity-100" />
                      </span>
                    </Link>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
