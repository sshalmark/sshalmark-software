import Link from "next/link";
import { getPageMetaByPath } from "@/lib/navigation";
import { ArrowRightIcon, SubMenuIcon } from "@/components/Icons";

interface ComingSoonPageProps {
  path: string;
}

export function ComingSoonPage({ path }: ComingSoonPageProps) {
  const meta = getPageMetaByPath(path);

  if (!meta) {
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <div className="rounded-lg border border-[#e6e8eb] bg-white px-6 py-8 text-center">
          <h1 className="text-[16px] font-medium text-[#171717]">
            Module Coming Soon
          </h1>
          <p className="mt-1.5 text-[13px] text-[#6b7280]">
            This section is scheduled for upcoming release.
          </p>
        </div>
      </main>
    );
  }

  const { category, item } = meta;

  return (
    <div className="flex flex-1 flex-col bg-[#fafafa]">
      {/* Secondary Toolbar matching design reference */}
      <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4">
        <div className="flex items-center gap-2 text-[12.5px] min-w-0">
          <Link
            href="/"
            className="text-[#6b7280] transition-colors hover:text-[#171717]"
          >
            Overview
          </Link>
          <span className="text-[#d4d4d8]">/</span>
          <span className="text-[#6b7280]">{category.label}</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            {item.label}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b] sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#18a957]" />
            <span>{category.label}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857]">
            Coming Soon
          </span>
        </div>
      </div>

      {/* Main Content Workspace */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
        <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
          {/* Module Header */}
          <div className="flex flex-col gap-3 border-b border-[#e6e8eb] px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name={item.icon} className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-[18px] font-medium tracking-[-0.01em] text-[#171717]">
                    {item.label}
                  </h1>
                  <span className="rounded-full border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-0.5 text-[11px] font-medium text-[#52525b]">
                    {category.label}
                  </span>
                </div>
                <p className="mt-1 text-[13px] font-normal text-[#6b7280]">
                  {item.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-center">
              <span className="inline-flex h-8 items-center gap-2 rounded-md border border-[#bbf7d0] bg-[#18a957] px-3.5 text-[12.5px] font-medium text-white">
                Coming Soon
              </span>
            </div>
          </div>

          {/* Crisp Table Schema Preview matching screenshot visual language */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-10 px-4 py-2.5 text-[11.5px] font-medium text-[#8b8d94]">
                    #
                  </th>
                  {item.previewColumns.map((col) => (
                    <th
                      key={col}
                      className="border-l border-[#f0f1f3] px-3.5 py-2.5 text-[12px] font-medium text-[#27272a]"
                    >
                      <span className="flex items-center gap-1.5">
                        <span>{col}</span>
                        <span className="text-[11px] font-normal text-[#9ca3af]">
                          field
                        </span>
                      </span>
                    </th>
                  ))}
                  <th className="w-12 border-l border-[#f0f1f3] px-3 py-2.5 text-right text-[11.5px] font-normal text-[#9ca3af]">
                    view
                  </th>
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4].map((rowIndex) => (
                  <tr
                    key={rowIndex}
                    className="border-b border-[#f0f1f3] last:border-b-0"
                  >
                    <td className="px-4 py-3 text-[12px] text-[#9ca3af]">
                      {rowIndex}
                    </td>
                    {item.previewColumns.map((col) => (
                      <td
                        key={`${rowIndex}-${col}`}
                        className="border-l border-[#f4f4f6] px-3.5 py-3"
                      >
                        <div className="h-3 w-24 rounded bg-[#f4f4f5]" />
                      </td>
                    ))}
                    <td className="border-l border-[#f4f4f6] px-3 py-3 text-right">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#e6e8eb] text-[#a1a1aa]">
                        <ArrowRightIcon className="h-3 w-3" />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Notice Footer */}
          <div className="flex flex-col gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[12.5px] font-normal text-[#6b7280]">
              This module is currently under development and will be available in an upcoming SS Halmark release.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#047857] hover:text-[#18a957]"
            >
              <span>All modules</span>
              <ArrowRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>

        {/* Sibling Modules Strip */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[12.5px] font-medium text-[#27272a]">
              More in {category.label}
            </h2>
            <span className="text-[11.5px] text-[#8b8d94]">
              {category.items.length} modules
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {category.items.map((sibling) => {
              const isCurrent = sibling.href === item.href;
              return (
                <Link
                  key={sibling.href}
                  href={sibling.href}
                  className={`group flex items-center justify-between rounded-md border px-3 py-2 text-[12.5px] transition-colors ${
                    isCurrent
                      ? "border-[#bbf7d0] bg-[#ecfdf5] font-medium text-[#047857]"
                      : "border-[#e6e8eb] bg-[#fafafa] font-normal text-[#27272a] hover:border-[#d4d4d8] hover:bg-white"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <SubMenuIcon
                      name={sibling.icon}
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isCurrent
                          ? "text-[#18a957]"
                          : "text-[#6b7280] group-hover:text-[#18a957]"
                      }`}
                    />
                    <span className="truncate">{sibling.label}</span>
                  </span>
                  <ArrowRightIcon
                    className={`h-3 w-3 shrink-0 transition-opacity ${
                      isCurrent
                        ? "text-[#18a957]"
                        : "text-[#9ca3af] opacity-0 group-hover:opacity-100"
                    }`}
                  />
                </Link>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
