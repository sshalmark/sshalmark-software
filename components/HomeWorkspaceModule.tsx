"use client";

import { useMemo } from "react";
import Link from "next/link";
import { NAVIGATION_MENU } from "@/lib/navigation";
import { useAuth } from "@/components/AuthProvider";
import { ArrowRightIcon, SubMenuIcon } from "@/components/Icons";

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

  const roleDescription = isSuperAdmin
    ? "Super Admin — Full Access (View, Add, Edit & Delete)"
    : session?.roleType === "admin"
      ? "Admin — View & Entry Access (Edit & Delete restricted)"
      : "Operator — Assigned Module Access (Edit & Delete restricted)";

  return (
    <div className="flex flex-1 flex-col bg-[#fafafa]">
      {/* Secondary Toolbar */}
      <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4">
        <div className="flex items-center gap-2 text-[12.5px]">
          <span className="font-medium text-[#171717]">SS Halmark</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="text-[#6b7280]">All Accessible Modules</span>
        </div>

        <div className="flex items-center gap-2">
          {canAccessPath("/utilities/settings") ? (
            <Link
              href="/utilities/settings"
              className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-medium text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717]"
            >
              Settings &amp; Indexes
            </Link>
          ) : null}
          <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            {visibleMenu.length} Menus · {totalPages} Pages
          </span>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 p-4 sm:p-5">
        <section className="rounded-lg border border-[#e6e8eb] bg-white px-5 py-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-[18px] font-medium tracking-[-0.01em] text-[#171717]">
                SS Halmark Workspace
              </h1>
              <p className="mt-1 text-[13px] font-normal text-[#6b7280]">
                {roleDescription}
              </p>
            </div>
            <span
              className={`inline-flex h-8 shrink-0 items-center rounded-md px-3.5 text-[12px] font-medium ${
                isSuperAdmin
                  ? "bg-[#18a957] text-white"
                  : "border border-[#d4d4d8] bg-[#f4f4f5] text-[#27272a]"
              }`}
            >
              {session?.email || "Authenticated"}
            </span>
          </div>
        </section>

        {/* Grouped Module Directory */}
        {visibleMenu.length === 0 ? (
          <div className="rounded-lg border border-[#e6e8eb] bg-white p-8 text-center text-[13px] text-[#6b7280]">
            No modules are assigned to this account. Please contact the Super
            Admin.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visibleMenu.map((category) => (
              <section
                key={category.id}
                className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white"
              >
                <div className="flex items-center justify-between border-b border-[#e6e8eb] bg-[#fafafa] px-4 py-3">
                  <div>
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      {category.label}
                    </h2>
                    <p className="mt-0.5 text-[12px] font-normal text-[#6b7280]">
                      {category.description}
                    </p>
                  </div>
                  <span className="shrink-0 rounded border border-[#e4e4e7] bg-white px-2 py-0.5 text-[11px] font-normal text-[#6b7280]">
                    {category.items.length}{" "}
                    {category.items.length === 1 ? "page" : "pages"}
                  </span>
                </div>

                <div className="divide-y divide-[#f0f1f3]">
                  {category.items.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="group flex items-center justify-between px-4 py-2.5 transition-colors hover:bg-[#fafafa]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#eceef0] bg-[#fafafa] text-[#6b7280] transition-colors group-hover:border-[#bbf7d0] group-hover:bg-[#ecfdf5] group-hover:text-[#18a957]">
                          <SubMenuIcon name={item.icon} className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-[#171717]">
                            {item.label}
                          </div>
                          <div className="truncate text-[11.5px] font-normal text-[#8b8d94]">
                            {item.description}
                          </div>
                        </div>
                      </div>

                      <div className="ml-3 flex shrink-0 items-center gap-2.5">
                        {item.ready ? (
                          <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                            Active
                          </span>
                        ) : (
                          <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] font-normal text-[#6b7280]">
                            Coming Soon
                          </span>
                        )}
                        <span className="flex h-6 w-6 items-center justify-center rounded border border-[#e6e8eb] text-[#9ca3af] transition-colors group-hover:border-[#d4d4d8] group-hover:text-[#171717]">
                          <ArrowRightIcon className="h-3 w-3" />
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
