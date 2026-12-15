"use client";

import { useMemo } from "react";
import Link from "next/link";
import { NAVIGATION_MENU } from "@/lib/navigation";
import { useAuth } from "@/components/AuthProvider";
import { ArrowRightIcon, CategoryIcon, SubMenuIcon } from "@/components/Icons";

const SUBMENU_CARD_SHADES = [
  {
    card: "border-[#bbf7d0] bg-[#ecfdf5] hover:border-[#34d399] hover:bg-[#d1fae5]/75",
    iconBox: "border-[#a7f3d0] bg-white text-[#059669]",
    text: "text-[#064e3b]",
    arrow: "text-[#059669]",
  },
  {
    card: "border-[#fde68a] bg-[#fffbeb] hover:border-[#f59e0b] hover:bg-[#fef3c7]/80",
    iconBox: "border-[#fde68a] bg-white text-[#d97706]",
    text: "text-[#78350f]",
    arrow: "text-[#d97706]",
  },
  {
    card: "border-[#bae6fd] bg-[#f0f9ff] hover:border-[#38bdf8] hover:bg-[#e0f2fe]/85",
    iconBox: "border-[#bae6fd] bg-white text-[#0284c7]",
    text: "text-[#0c4a6e]",
    arrow: "text-[#0284c7]",
  },
  {
    card: "border-[#ddd6fe] bg-[#f5f3ff] hover:border-[#a78bfa] hover:bg-[#ede9fe]/85",
    iconBox: "border-[#ddd6fe] bg-white text-[#7c3aed]",
    text: "text-[#4c1d95]",
    arrow: "text-[#7c3aed]",
  },
  {
    card: "border-[#fed7aa] bg-[#fff7ed] hover:border-[#fb923c] hover:bg-[#ffedd5]/85",
    iconBox: "border-[#fed7aa] bg-white text-[#ea580c]",
    text: "text-[#7c2d12]",
    arrow: "text-[#ea580c]",
  },
  {
    card: "border-[#99f6e4] bg-[#f0fdfa] hover:border-[#2dd4bf] hover:bg-[#ccfbf1]/75",
    iconBox: "border-[#99f6e4] bg-white text-[#0d9488]",
    text: "text-[#134e4a]",
    arrow: "text-[#0d9488]",
  },
  {
    card: "border-[#fecdd3] bg-[#fff1f2] hover:border-[#fb7185] hover:bg-[#ffe4e6]/80",
    iconBox: "border-[#fecdd3] bg-white text-[#e11d48]",
    text: "text-[#881337]",
    arrow: "text-[#e11d48]",
  },
];

export function HomeWorkspaceModule() {
  const { session, isSuperAdmin, canAccessPath } = useAuth();

  const visibleMenu = useMemo(
    () =>
      NAVIGATION_MENU.map((category) => ({
        ...category,
        items: category.items.filter((item) => canAccessPath(item.href)),
      })).filter((category) => category.items.length > 0),
    [canAccessPath]
  );

  const totalPages = useMemo(
    () => visibleMenu.reduce((sum, cat) => sum + cat.items.length, 0),
    [visibleMenu]
  );

  const roleLabel = isSuperAdmin
    ? "Super Admin"
    : session?.roleType === "admin"
      ? "Admin (View & Entry)"
      : "User";

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            DASHBOARD
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            {visibleMenu.length} Menus · {totalPages} Modules
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-[11px]">
          <span className="rounded border border-white/30 bg-white/15 px-2.5 py-0.5 font-normal text-white">
            {session?.email || "Authenticated"} · {roleLabel}
          </span>
        </div>
      </div>

      {/* Main Menus with Color-Shaded Submenu Cards (no outer blue parent container) */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {visibleMenu.length === 0 ? (
          <div className="mx-auto max-w-md border border-[#d4d4d8] bg-white px-6 py-8 text-center text-[13px] text-[#52525b]">
            No modules are assigned to this account. Please contact the Super
            Admin.
          </div>
        ) : (
          <div className="mx-auto w-full max-w-[1440px] space-y-5">
            {visibleMenu.map((category, catIdx) => (
              <section key={category.id} className="space-y-2">
                {/* Main Menu Heading */}
                <div className="flex items-center gap-2 border-b border-[#e4e4e7] pb-1.5">
                  <CategoryIcon
                    id={category.id}
                    className="h-4 w-4 text-[#c2410c]"
                  />
                  <h2 className="text-[13.5px] font-medium text-[#18181b]">
                    {category.label}
                  </h2>
                  <span className="text-[11px] font-normal text-[#71717a]">
                    ({category.items.length})
                  </span>
                </div>

                {/* Submenu Color-Shaded Cards */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {category.items.map((item, itemIdx) => {
                    const shade =
                      SUBMENU_CARD_SHADES[
                        (catIdx * 2 + itemIdx) % SUBMENU_CARD_SHADES.length
                      ];
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`group flex items-center justify-between gap-2.5 rounded-md border px-3 py-2.5 shadow-2xs transition-colors ${shade.card}`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded border ${shade.iconBox}`}
                          >
                            <SubMenuIcon
                              name={item.icon}
                              className="h-3.5 w-3.5"
                            />
                          </span>
                          <span
                            className={`truncate text-[12.5px] font-medium ${shade.text}`}
                          >
                            {item.label}
                          </span>
                        </span>
                        <ArrowRightIcon
                          className={`h-3.5 w-3.5 shrink-0 opacity-70 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100 ${shade.arrow}`}
                        />
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
