"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAVIGATION_MENU, type MenuCategoryId } from "@/lib/navigation";
import {
  ArrowRightIcon,
  CategoryIcon,
  ChevronDownIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SubMenuIcon,
} from "@/components/Icons";

import { useAuth } from "@/components/AuthProvider";

const DEFAULT_OPEN_SECTIONS: Record<MenuCategoryId, boolean> = {
  masters: true,
  transactions: true,
  crm: true,
  views: true,
  utilities: true,
};

export function AppSidebar() {
  const pathname = usePathname();
  const { session, canAccessPath } = useAuth();

  const [isCollapsed, setIsCollapsed] = useState(true);
  const [openSections, setOpenSections] = useState<
    Record<MenuCategoryId, boolean>
  >(DEFAULT_OPEN_SECTIONS);
  const [hoveredCategory, setHoveredCategory] = useState<MenuCategoryId | null>(
    null
  );

  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverTimer = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearHoverTimer();
    };
  }, []);

  const visibleMenuCategories = useMemo(
    () =>
      NAVIGATION_MENU.map((cat) => ({
        ...cat,
        items: cat.items.filter((item) => canAccessPath(item.href)),
      })).filter((cat) => cat.items.length > 0),
    [canAccessPath]
  );

  const activeCategoryId = useMemo(() => {
    const found = visibleMenuCategories.find((category) =>
      category.items.some((item) => item.href === pathname)
    );
    return found?.id ?? null;
  }, [pathname, visibleMenuCategories]);

  if (pathname === "/login" || !session) {
    return null;
  }

  const toggleSection = (id: MenuCategoryId) => {
    setOpenSections((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const handleToggleCollapse = () => {
    clearHoverTimer();
    setHoveredCategory(null);
    setIsCollapsed((prev) => !prev);
  };

  const handleIconMouseEnter = (id: MenuCategoryId) => {
    clearHoverTimer();
    setHoveredCategory(id);
  };

  const handleIconMouseLeave = () => {
    clearHoverTimer();
    hoverCloseTimerRef.current = setTimeout(() => {
      setHoveredCategory(null);
    }, 120);
  };

  return (
    <aside
      aria-label="Sidebar navigation"
      className={`relative z-30 hidden shrink-0 flex-col border-r border-[#e6e8eb] bg-white transition-[width] duration-200 print:hidden md:sticky md:top-12 md:flex md:h-[calc(100vh-48px)] ${
        isCollapsed ? "w-[56px]" : "w-[252px]"
      }`}
    >
      {/* Sidebar Top Control Bar (matches 44px secondary toolbar height) */}
      <div
        className={`flex h-11 shrink-0 items-center border-b border-[#e6e8eb] ${
          isCollapsed ? "justify-center px-2" : "justify-between px-3.5"
        }`}
      >
        {!isCollapsed && (
          <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-[#8b8d94]">
            Menu
          </span>
        )}
        <button
          type="button"
          onClick={handleToggleCollapse}
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#52525b] transition-colors hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717]"
        >
          {isCollapsed ? (
            <PanelLeftOpenIcon className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftCloseIcon className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Collapsed Rail Mode: Icons + Hover Popover with Menu Name & Submenu */}
      {isCollapsed ? (
        <nav
          aria-label="Collapsed main menu"
          className="flex flex-1 flex-col items-center gap-1.5 py-3"
        >
          {visibleMenuCategories.map((category) => {
            const isActiveCategory = activeCategoryId === category.id;
            const isHovered = hoveredCategory === category.id;

            return (
              <div
                key={category.id}
                className="relative flex w-full justify-center"
                onMouseEnter={() => handleIconMouseEnter(category.id)}
                onMouseLeave={handleIconMouseLeave}
              >
                <button
                  type="button"
                  aria-label={category.label}
                  aria-expanded={isHovered}
                  onClick={() =>
                    setHoveredCategory((prev) =>
                      prev === category.id ? null : category.id
                    )
                  }
                  className={`relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border transition-colors ${
                    isActiveCategory
                      ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#18a957]"
                      : isHovered
                        ? "border-[#e4e4e7] bg-[#f4f4f5] text-[#171717]"
                        : "border-transparent bg-transparent text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#171717]"
                  }`}
                >
                  <CategoryIcon id={category.id} className="h-4 w-4" />
                  {isActiveCategory && (
                    <span
                      className="absolute -left-[9px] top-2 bottom-2 w-[2.5px] rounded-r-full bg-[#18a957]"
                      aria-hidden="true"
                    />
                  )}
                </button>

                {/* Hover Popover showing Menu Name + Submenu Links */}
                {isHovered && (
                  <div
                    role="menu"
                    aria-label={`${category.label} menu`}
                    className="absolute left-[calc(100%-2px)] top-0 z-50 pl-2.5"
                  >
                    <div className="w-[248px] rounded-lg border border-[#e4e4e7] bg-white shadow-[0_12px_32px_-6px_rgba(0,0,0,0.1),0_2px_6px_-1px_rgba(0,0,0,0.05)]">
                      <div className="flex items-center justify-between border-b border-[#f0f1f3] px-3 py-2">
                        <span className="flex items-center gap-2 text-[12.5px] font-medium text-[#171717]">
                          <CategoryIcon
                            id={category.id}
                            className="h-3.5 w-3.5 text-[#18a957]"
                          />
                          <span>{category.label}</span>
                        </span>
                        <span className="text-[11px] font-normal text-[#9ca3af]">
                          {category.items.length}{" "}
                          {category.items.length === 1 ? "page" : "pages"}
                        </span>
                      </div>

                      <div className="max-h-[65vh] overflow-y-auto p-1.5">
                        {category.items.map((item) => {
                          const isCurrent = pathname === item.href;
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              role="menuitem"
                              onClick={() => setHoveredCategory(null)}
                              className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition-colors ${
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
                                <span className="truncate">{item.label}</span>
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
      ) : (
        /* Expanded Accordion Sidebar Mode (All Accordions Open by Default) */
        <nav
          aria-label="Expanded main menu"
          className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-1.5"
        >
          {visibleMenuCategories.map((category) => {
            const isSectionOpen = openSections[category.id];
            const isActiveCategory = activeCategoryId === category.id;

            return (
              <div
                key={category.id}
                className="border-b border-[#f2f3f5] pb-1.5 last:border-b-0"
              >
                <button
                  type="button"
                  aria-expanded={isSectionOpen}
                  onClick={() => toggleSection(category.id)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors ${
                    isActiveCategory
                      ? "bg-[#fafafa] text-[#171717]"
                      : "text-[#3f3f46] hover:bg-[#f5f6f8] hover:text-[#171717]"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <CategoryIcon
                      id={category.id}
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isActiveCategory ? "text-[#18a957]" : "text-[#6b7280]"
                      }`}
                    />
                    <span className="text-[12.5px] font-medium">
                      {category.label}
                    </span>
                  </span>

                  <span className="flex items-center gap-1.5">
                    <span className="text-[10.5px] font-normal text-[#9ca3af]">
                      {category.items.length}
                    </span>
                    <ChevronDownIcon
                      className={`h-3.5 w-3.5 text-[#8b8d94] transition-transform duration-150 ${
                        isSectionOpen ? "rotate-0" : "-rotate-90"
                      }`}
                    />
                  </span>
                </button>

                {isSectionOpen && (
                  <div className="mt-1 space-y-0.5 pl-2">
                    {category.items.map((item) => {
                      const isCurrent = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition-colors ${
                            isCurrent
                              ? "bg-[#ecfdf5] font-medium text-[#047857]"
                              : "font-normal text-[#52525b] hover:bg-[#f5f6f8] hover:text-[#171717]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <SubMenuIcon
                              name={item.icon}
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isCurrent
                                  ? "text-[#18a957]"
                                  : "text-[#8b8d94] group-hover:text-[#18a957]"
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {isCurrent && (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#18a957]" />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      )}
    </aside>
  );
}
