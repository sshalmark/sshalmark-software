"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ALL_SUBMENU_ITEMS,
  NAVIGATION_MENU,
  type MenuCategoryId,
} from "@/lib/navigation";
import { fetchBusinessSettings } from "@/lib/settings";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import {
  ArrowRightIcon,
  BrandMark,
  CategoryIcon,
  ChevronDownIcon,
  CloseIcon,
  InstallAppIcon,
  MenuHamburgerIcon,
  PrintIcon,
  ReloadIcon,
  SearchIcon,
  SubMenuIcon,
} from "@/components/Icons";
import { usePrinter } from "@/components/PrinterProvider";
import { usePwa } from "@/components/PwaProvider";
import { useAuth } from "@/components/AuthProvider";

export function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { session, isSuperAdmin, canAccessPath, logout } = useAuth();
  const { connectedPrinter, rememberedPrinter, isReconnecting, openPrinterModal } =
    usePrinter();
  const {
    brand: pwaBrand,
    canPromptInstall,
    isStandalone,
    isInstalling,
    triggerInstall,
  } = usePwa();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedQuery = useDebouncedValue(searchQuery, 120);
  const [openMenuId, setOpenMenuId] = useState<MenuCategoryId | null>(null);
  const [brandLogoUrl, setBrandLogoUrl] = useState("");
  const [brandCompanyName, setBrandCompanyName] = useState("SS Halmark");

  useEffect(() => {
    if (!session) return;
    let active = true;

    const loadBrand = () => {
      fetchBusinessSettings()
        .then((settings) => {
          if (!active) return;
          setBrandLogoUrl(settings.info.logoUrl.trim());
          setBrandCompanyName(
            settings.info.companyName.trim() || "SS Halmark"
          );
        })
        .catch(() => undefined);
    };

    loadBrand();
    window.addEventListener("ss-halmark-settings-updated", loadBrand);
    return () => {
      active = false;
      window.removeEventListener("ss-halmark-settings-updated", loadBrand);
    };
  }, [session]);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const navContainerRef = useRef<HTMLElement>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverTimer = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const closeAllMenus = () => {
    clearHoverTimer();
    setOpenMenuId(null);
    setMobileOpen(false);
    setSearchOpen(false);
  };

  const handleMenuEnter = (id: MenuCategoryId) => {
    clearHoverTimer();
    setOpenMenuId(id);
  };

  const handleMenuLeave = () => {
    clearHoverTimer();
    hoverCloseTimerRef.current = setTimeout(() => {
      setOpenMenuId(null);
    }, 120);
  };

  const toggleSearchModal = (nextOpen?: boolean) => {
    clearHoverTimer();
    setOpenMenuId(null);
    setMobileOpen(false);
    setSearchOpen((prev) => {
      const target = typeof nextOpen === "boolean" ? nextOpen : !prev;
      if (target) setSearchQuery("");
      return target;
    });
  };

  useEffect(() => {
    const handlePopState = () => {
      clearHoverTimer();
      setOpenMenuId(null);
      setMobileOpen(false);
      setSearchOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.key) return;
      if (event.key === "Escape") {
        clearHoverTimer();
        setOpenMenuId(null);
        setMobileOpen(false);
        setSearchOpen(false);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        clearHoverTimer();
        setOpenMenuId(null);
        setMobileOpen(false);
        setSearchOpen((prev) => {
          const next = !prev;
          if (next) setSearchQuery("");
          return next;
        });
      }
    };

    const handlePointerDownOutside = (event: MouseEvent) => {
      if (
        navContainerRef.current &&
        !navContainerRef.current.contains(event.target as Node)
      ) {
        clearHoverTimer();
        setOpenMenuId(null);
      }
    };

    window.addEventListener("popstate", handlePopState);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDownOutside);
    return () => {
      clearHoverTimer();
      window.removeEventListener("popstate", handlePopState);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDownOutside);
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

  const visibleMenuCategories = useMemo(
    () =>
      NAVIGATION_MENU.map((cat) => ({
        ...cat,
        items: cat.items.filter((item) => canAccessPath(item.href)),
      })).filter((cat) => cat.items.length > 0),
    [canAccessPath]
  );

  const visibleSubmenuItems = useMemo(
    () => ALL_SUBMENU_ITEMS.filter((item) => canAccessPath(item.href)),
    [canAccessPath]
  );

  const activeCategoryId = useMemo(() => {
    const found = visibleMenuCategories.find((category) =>
      category.items.some((item) => item.href === pathname)
    );
    return found?.id ?? null;
  }, [pathname, visibleMenuCategories]);

  const filteredItems = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return visibleSubmenuItems;
    return visibleSubmenuItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.categoryLabel.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [debouncedQuery, visibleSubmenuItems]);

  if (pathname === "/login" || !session) {
    return null;
  }

  const roleBadgeLabel = isSuperAdmin
    ? "Super Admin"
    : session.roleType === "admin"
      ? "Admin"
      : "User";

  const avatarInitials =
    session.email.slice(0, 2).toUpperCase() || "SS";

  return (
    <>
      <header className="sticky top-0 z-40 h-12 w-full border-b border-[#e6e8eb] bg-white print:hidden">
        <div className="mx-auto flex h-full w-full items-center justify-between gap-4 px-4">
          {/* Left: SS Halmark Brand + Hover/Click Main Menu Dropdowns */}
          <div className="flex min-w-0 items-center gap-5">
            <Link
              href="/"
              onClick={closeAllMenus}
              className="flex shrink-0 items-center gap-2 py-1 pr-1 text-[13.5px] font-medium tracking-[-0.01em] text-[#171717] transition-opacity hover:opacity-85 border-0 outline-none focus:outline-none"
            >
              {brandLogoUrl ? (
                <Image
                  src={brandLogoUrl}
                  alt={brandCompanyName}
                  width={110}
                  height={32}
                  unoptimized
                  className="h-8 w-auto max-w-[120px] shrink-0 object-contain border-0 outline-none"
                />
              ) : (
                <BrandMark className="h-5 w-5 shrink-0 border-0 outline-none" />
              )}
              {/* <span>{brandCompanyName}</span> */}
            </Link>

            <nav
              ref={navContainerRef}
              aria-label="Main header navigation"
              className="hidden items-center gap-1 md:flex"
            >
              {visibleMenuCategories.map((category) => {
                const isOpen = openMenuId === category.id;
                const isActive = activeCategoryId === category.id;

                return (
                  <div
                    key={category.id}
                    className="relative"
                    onMouseEnter={() => handleMenuEnter(category.id)}
                    onMouseLeave={handleMenuLeave}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-haspopup="menu"
                      onClick={() => {
                        clearHoverTimer();
                        setOpenMenuId((prev) =>
                          prev === category.id ? null : category.id
                        );
                      }}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition-colors ${
                        isActive
                          ? "bg-[#ecfdf5] font-medium text-[#047857]"
                          : isOpen
                            ? "bg-[#f4f4f5] font-medium text-[#171717]"
                            : "font-normal text-[#3f3f46] hover:bg-[#f4f4f5] hover:text-[#171717]"
                      }`}
                    >
                      <CategoryIcon
                        id={category.id}
                        className={`h-3.5 w-3.5 ${
                          isActive || isOpen ? "text-[#18a957]" : "text-[#6b7280]"
                        }`}
                      />
                      <span>{category.label}</span>
                      <ChevronDownIcon
                        className={`h-3 w-3 text-[#8b8d94] transition-transform duration-150 ${
                          isOpen ? "rotate-180" : "rotate-0"
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div
                        role="menu"
                        aria-label={`${category.label} submenu`}
                        className="absolute left-0 top-full z-50 pt-1.5"
                      >
                        <div className="w-[260px] rounded-lg border border-[#e4e4e7] bg-white shadow-[0_14px_34px_-6px_rgba(0,0,0,0.12),0_4px_10px_-2px_rgba(0,0,0,0.05)]">
                          <div className="flex items-center justify-between border-b border-[#f0f1f3] px-3 py-2">
                            <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#171717]">
                              <CategoryIcon
                                id={category.id}
                                className="h-3.5 w-3.5 text-[#18a957]"
                              />
                              <span>{category.label}</span>
                            </span>
                            <span className="text-[10.5px] font-normal text-[#9ca3af]">
                              {category.items.length}{" "}
                              {category.items.length === 1 ? "page" : "pages"}
                            </span>
                          </div>

                          <div className="max-h-[70vh] overflow-y-auto p-1.5">
                            {category.items.map((item) => {
                              const isCurrent = pathname === item.href;
                              return (
                                <Link
                                  key={item.href}
                                  href={item.href}
                                  role="menuitem"
                                  onClick={closeAllMenus}
                                  className={`group flex items-center justify-between rounded-md px-2.5 py-1.5 text-[12.5px] transition-colors ${
                                    isCurrent
                                      ? "bg-[#ecfdf5] font-medium text-[#047857]"
                                      : "font-normal text-[#27272a] hover:bg-[#f5f6f8] hover:text-[#171717]"
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <SubMenuIcon
                                      name={item.icon}
                                      className={`h-3.5 w-3.5 shrink-0 ${
                                        isCurrent
                                          ? "text-[#18a957]"
                                          : "text-[#6b7280] group-hover:text-[#18a957]"
                                      }`}
                                    />
                                    <span className="truncate">
                                      {item.label}
                                    </span>
                                  </span>
                                  {isCurrent ? (
                                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#18a957]" />
                                  ) : (
                                    <ArrowRightIcon className="h-3 w-3 shrink-0 text-[#9ca3af] opacity-0 transition-opacity group-hover:opacity-100" />
                                  )}
                                </Link>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>

          {/* Right: Install App + Connect Printer + Quick Search pill + Minimal Avatar + Mobile trigger */}
          <div className="flex shrink-0 items-center gap-2.5">
            {!isStandalone && (
              <button
                type="button"
                disabled={isInstalling}
                onClick={() => {
                  closeAllMenus();
                  void triggerInstall();
                }}
                title={
                  canPromptInstall
                    ? `Install ${pwaBrand.companyName} app`
                    : `Install ${pwaBrand.companyName} on your device`
                }
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 text-[12px] font-medium text-[#047857] transition-colors hover:bg-[#d1fae5]/70 disabled:cursor-wait disabled:opacity-60"
              >
                <InstallAppIcon className="h-3.5 w-3.5 text-[#18a957]" />
                <span className="hidden sm:inline">
                  {isInstalling ? "Installing..." : "Install App"}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                closeAllMenus();
                openPrinterModal();
              }}
              title={
                connectedPrinter
                  ? `Connected: ${connectedPrinter.name}`
                  : rememberedPrinter
                    ? `Saved Printer: ${rememberedPrinter.name} (Click to reconnect)`
                    : "Connect USB or Bluetooth Thermal Printer"
              }
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors ${
                connectedPrinter
                  ? "border-[#bbf7d0] bg-[#ecfdf5] font-medium text-[#047857] hover:bg-[#d1fae5]/70"
                  : rememberedPrinter
                    ? "border-[#fde68a] bg-[#fffbeb] font-medium text-[#b45309] hover:bg-[#fef3c7]/50"
                    : "border-[#e4e4e7] bg-[#fafafa] font-normal text-[#3f3f46] hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717]"
              }`}
            >
              <PrintIcon
                className={`h-3.5 w-3.5 ${
                  connectedPrinter
                    ? "text-[#18a957]"
                    : rememberedPrinter
                      ? "text-[#b45309]"
                      : "text-[#6b7280]"
                }`}
              />
              {connectedPrinter && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#18a957]" />
              )}
              <span className="hidden max-w-[140px] truncate sm:inline">
                {connectedPrinter
                  ? connectedPrinter.name
                  : isReconnecting && rememberedPrinter
                    ? `Connecting...`
                    : rememberedPrinter
                      ? `Reconnect: ${rememberedPrinter.name}`
                      : "Connect Printer"}
              </span>
            </button>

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

            <button
              type="button"
              onClick={() => {
                closeAllMenus();
                window.location.reload();
              }}
              title="Reload page"
              aria-label="Reload page"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717]"
            >
              <ReloadIcon className="h-3.5 w-3.5" />
            </button>

            {canAccessPath("/utilities/user-accounts") ? (
              <Link
                href="/utilities/user-accounts"
                title={`${session.email} (${roleBadgeLabel})`}
                onClick={closeAllMenus}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#e4e4e7] bg-[#f4f4f5] text-[11px] font-medium text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:text-[#171717]"
              >
                {avatarInitials}
              </Link>
            ) : (
              <span
                title={`${session.email} (${roleBadgeLabel})`}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#e4e4e7] bg-[#f4f4f5] text-[11px] font-medium text-[#3f3f46]"
              >
                {avatarInitials}
              </span>
            )}

            <span
              className={`hidden rounded border px-2 py-0.5 text-[10.5px] font-medium lg:inline-flex ${
                isSuperAdmin
                  ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                  : session.roleType === "admin"
                    ? "border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                    : "border-[#e4e4e7] bg-[#f4f4f5] text-[#52525b]"
              }`}
            >
              {roleBadgeLabel}
            </span>

            <button
              type="button"
              onClick={() => {
                closeAllMenus();
                void logout();
              }}
              className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#fecaca] bg-[#fef2f2] px-2.5 text-[11.5px] font-medium text-[#b91c1c] transition-colors hover:bg-[#fee2e2]"
            >
              Logout
            </button>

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
              {visibleMenuCategories.map((category) => (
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
