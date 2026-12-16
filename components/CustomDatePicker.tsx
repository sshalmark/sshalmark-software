"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { focusNextFormControl } from "@/lib/keyboardNav";
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";

const MONTH_OPTIONS: SelectOption[] = [
  { value: "0", label: "January" },
  { value: "1", label: "February" },
  { value: "2", label: "March" },
  { value: "3", label: "April" },
  { value: "4", label: "May" },
  { value: "5", label: "June" },
  { value: "6", label: "July" },
  { value: "7", label: "August" },
  { value: "8", label: "September" },
  { value: "9", label: "October" },
  { value: "10", label: "November" },
  { value: "11", label: "December" },
];

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const HOUR_OPTIONS: SelectOption[] = Array.from({ length: 12 }, (_, i) => {
  const num = String(i + 1).padStart(2, "0");
  return { value: num, label: num };
});

const MINUTE_OPTIONS: SelectOption[] = Array.from({ length: 60 }, (_, i) => {
  const num = String(i).padStart(2, "0");
  return { value: num, label: num };
});

const MERIDIEM_OPTIONS: SelectOption[] = [
  { value: "AM", label: "AM" },
  { value: "PM", label: "PM" },
];

interface ParsedValue {
  year: number;
  month: number; // 0-11
  day: number; // 1-31
  hour24: number; // 0-23
  minute: number; // 0-59
}

function parseDateValue(raw: string): ParsedValue | null {
  if (!raw) return null;
  const [datePart, timePart] = raw.split("T");
  const datePieces = datePart?.split("-").map(Number);
  if (!datePieces || datePieces.length !== 3 || datePieces.some(Number.isNaN)) {
    return null;
  }
  const [year, monthOneBased, day] = datePieces;
  if (!year || !monthOneBased || !day) return null;

  let hour24 = 9;
  let minute = 0;
  if (timePart) {
    const [h, m] = timePart.split(":").map(Number);
    if (!Number.isNaN(h) && !Number.isNaN(m)) {
      hour24 = h;
      minute = m;
    }
  }

  return {
    year,
    month: monthOneBased - 1,
    day,
    hour24,
    minute,
  };
}

function formatIsoDate(
  year: number,
  monthZeroBased: number,
  day: number,
  showTime: boolean,
  hour24: number,
  minute: number
): string {
  const yyyy = String(year).padStart(4, "0");
  const mm = String(monthZeroBased + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  if (!showTime) return `${yyyy}-${mm}-${dd}`;
  const hh = String(hour24).padStart(2, "0");
  const min = String(minute).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function formatDisplayLabel(raw: string, showTime: boolean): string {
  const parsed = parseDateValue(raw);
  if (!parsed) return "";
  const dateObj = new Date(parsed.year, parsed.month, parsed.day);
  const dateLabel = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(dateObj);

  if (!showTime) return dateLabel;
  const meridiem = parsed.hour24 >= 12 ? "PM" : "AM";
  const h12 = parsed.hour24 % 12 === 0 ? 12 : parsed.hour24 % 12;
  return `${dateLabel} · ${String(h12).padStart(2, "0")}:${String(
    parsed.minute
  ).padStart(2, "0")} ${meridiem}`;
}

function toHour12Parts(hour24: number): { hour12: string; meridiem: "AM" | "PM" } {
  const meridiem: "AM" | "PM" = hour24 >= 12 ? "PM" : "AM";
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return { hour12: String(h12).padStart(2, "0"), meridiem };
}

function toHour24(hour12Str: string, meridiem: string): number {
  const h12 = Number(hour12Str) || 12;
  if (meridiem === "AM") return h12 === 12 ? 0 : h12;
  return h12 === 12 ? 12 : h12 + 12;
}

interface CustomDatePickerProps {
  id?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  showTime?: boolean;
  minYear?: number;
  maxYear?: number;
  compact?: boolean;
  className?: string;
}

export function CustomDatePicker({
  id,
  ariaLabel = "Select date",
  value,
  onChange,
  placeholder = "Select date",
  disabled = false,
  showTime = false,
  minYear = 1970,
  maxYear = 2050,
  compact = false,
  className = "",
}: CustomDatePickerProps) {
  const parsed = useMemo(() => parseDateValue(value), [value]);

  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState<number>(parsed?.year ?? 2026);
  const [viewMonth, setViewMonth] = useState<number>(parsed?.month ?? 0);
  const [focusedDay, setFocusedDay] = useState<number>(parsed?.day ?? 1);
  const [todayInfo, setTodayInfo] = useState<{
    year: number;
    month: number;
    day: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dayButtonRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({
    position: "fixed",
    top: -9999,
    left: -9999,
    zIndex: 9999,
  });

  const yearOptions = useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = [];
    for (let y = minYear; y <= maxYear; y++) {
      list.push({ value: String(y), label: String(y) });
    }
    return list;
  }, [minYear, maxYear]);

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popoverWidth = Math.min(296, window.innerWidth - 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpwards = spaceBelow < 320 && spaceAbove > spaceBelow;
    const clampedLeft = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - popoverWidth - 8)
    );

    if (openUpwards) {
      setPopoverStyle({
        position: "fixed",
        left: clampedLeft,
        bottom: window.innerHeight - rect.top + 4,
        width: popoverWidth,
        zIndex: 9999,
      });
    } else {
      setPopoverStyle({
        position: "fixed",
        left: clampedLeft,
        top: rect.bottom + 4,
        width: popoverWidth,
        zIndex: 9999,
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    updatePopoverPosition();

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const inContainer = containerRef.current?.contains(target);
      const inPopover = popoverRef.current?.contains(target);
      const inNestedPortal = Boolean(
        target.closest('[data-popover-panel="true"]')
      );
      if (!inContainer && !inPopover && !inNestedPortal) {
        setIsOpen(false);
      }
    };

    const handleReposition = () => updatePopoverPosition();

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isOpen, updatePopoverPosition]);

  const openCalendar = () => {
    if (disabled) return;
    const base = parseDateValue(value);
    const today = new Date();
    setTodayInfo({
      year: today.getFullYear(),
      month: today.getMonth(),
      day: today.getDate(),
    });
    const targetYear = base?.year ?? today.getFullYear();
    const targetMonth = base?.month ?? today.getMonth();
    const targetDay = base?.day ?? today.getDate();

    setViewYear(targetYear);
    setViewMonth(targetMonth);
    setFocusedDay(targetDay);
    setIsOpen(true);

    requestAnimationFrame(() => {
      dayButtonRefs.current[targetDay]?.focus();
    });
  };

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

  const calendarCells = useMemo(() => {
    const cells: Array<{
      day: number;
      inCurrentMonth: boolean;
      key: string;
    }> = [];

    for (let i = firstWeekday - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      cells.push({ day: d, inCurrentMonth: false, key: `prev-${d}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, inCurrentMonth: true, key: `curr-${d}` });
    }
    const trailing = (7 - (cells.length % 7)) % 7;
    for (let d = 1; d <= trailing; d++) {
      cells.push({ day: d, inCurrentMonth: false, key: `next-${d}` });
    }

    return cells;
  }, [daysInMonth, firstWeekday, prevMonthDays]);

  const currentHour24 = parsed?.hour24 ?? 9;
  const currentMinute = parsed?.minute ?? 0;
  const { hour12, meridiem } = toHour12Parts(currentHour24);

  const selectDay = (day: number, advanceNext: boolean) => {
    const iso = formatIsoDate(
      viewYear,
      viewMonth,
      day,
      showTime,
      currentHour24,
      currentMinute
    );
    onChange(iso);
    setFocusedDay(day);

    if (!showTime) {
      setIsOpen(false);
      requestAnimationFrame(() => {
        if (advanceNext) {
          focusNextFormControl(triggerRef.current);
        } else {
          triggerRef.current?.focus();
        }
      });
    }
  };

  const handleTimeChange = (nextHour24: number, nextMinute: number) => {
    const targetYear = parsed?.year ?? viewYear;
    const targetMonth = parsed?.month ?? viewMonth;
    const targetDay = parsed?.day ?? focusedDay;
    onChange(
      formatIsoDate(
        targetYear,
        targetMonth,
        targetDay,
        true,
        nextHour24,
        nextMinute
      )
    );
  };

  const shiftMonth = (delta: number) => {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    if (nextMonth < 0) {
      nextMonth = 11;
      nextYear = Math.max(minYear, viewYear - 1);
    } else if (nextMonth > 11) {
      nextMonth = 0;
      nextYear = Math.min(maxYear, viewYear + 1);
    }
    setViewMonth(nextMonth);
    setViewYear(nextYear);
    setFocusedDay(1);
  };

  const handleTriggerKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>
  ) => {
    if (disabled) return;

    if (
      event.key === "Enter" ||
      event.key === "ArrowDown" ||
      event.key === " "
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (isOpen) {
        setIsOpen(false);
      } else {
        openCalendar();
      }
      return;
    }

    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
    }
  };

  const handleDayKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    day: number
  ) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      selectDay(day, true);
      if (showTime) {
        setIsOpen(false);
        requestAnimationFrame(() => focusNextFormControl(triggerRef.current));
      }
      return;
    }

    let nextDay: number | null = null;
    if (event.key === "ArrowRight") nextDay = Math.min(daysInMonth, day + 1);
    if (event.key === "ArrowLeft") nextDay = Math.max(1, day - 1);
    if (event.key === "ArrowDown") nextDay = Math.min(daysInMonth, day + 7);
    if (event.key === "ArrowUp") nextDay = Math.max(1, day - 7);

    if (nextDay !== null) {
      event.preventDefault();
      event.stopPropagation();
      setFocusedDay(nextDay);
      dayButtonRefs.current[nextDay]?.focus();
    }
  };

  const displayValue = formatDisplayLabel(value, showTime);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        disabled={disabled}
        data-enter-control="true"
        onClick={() => {
          if (isOpen) {
            setIsOpen(false);
          } else {
            openCalendar();
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-white text-left font-normal transition-colors focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#9ca3af] ${
          compact ? "h-7 px-2 text-[12px]" : "h-8 px-2.5 text-[12.5px]"
        } ${
          isOpen
            ? "border-[#18a957] ring-1 ring-[#18a957]/20"
            : "border-[#d4d4d8] hover:border-[#a1a1aa] focus:border-[#18a957]"
        }`}
      >
        <span
          className={`truncate ${
            displayValue ? "text-[#171717]" : "text-[#9ca3af]"
          }`}
        >
          {displayValue || placeholder}
        </span>
        <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-[#8b8d94]" />
      </button>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-popover-panel="true"
            role="dialog"
            aria-label="Calendar picker"
            style={popoverStyle}
            className="rounded-lg border border-[#e4e4e7] bg-white p-3 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.14),0_2px_8px_-2px_rgba(0,0,0,0.06)]"
          >
          {/* Month & Year Searchable Dropdowns */}
          <div className="mb-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#171717]"
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" />
            </button>

            <div className="min-w-0 flex-1">
              <SearchableSelect
                ariaLabel="Month"
                value={String(viewMonth)}
                onChange={(val) => {
                  const m = Number(val);
                  if (!Number.isNaN(m)) setViewMonth(m);
                }}
                options={MONTH_OPTIONS}
                searchPlaceholder="Month..."
                advanceOnEnterSelect={false}
                compact
              />
            </div>

            <div className="w-[86px] shrink-0">
              <SearchableSelect
                ariaLabel="Year"
                value={String(viewYear)}
                onChange={(val) => {
                  const y = Number(val);
                  if (!Number.isNaN(y)) setViewYear(y);
                }}
                options={yearOptions}
                searchPlaceholder="Year..."
                advanceOnEnterSelect={false}
                compact
              />
            </div>

            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5] hover:text-[#171717]"
            >
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="mb-1 grid grid-cols-7 text-center">
            {WEEKDAYS.map((dayName) => (
              <span
                key={dayName}
                className="py-1 text-[11px] font-medium text-[#8b8d94]"
              >
                {dayName}
              </span>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 gap-0.5">
            {calendarCells.map((cell) => {
              if (!cell.inCurrentMonth) {
                return (
                  <span
                    key={cell.key}
                    className="flex h-8 items-center justify-center text-[11.5px] font-normal text-[#d4d4d8]"
                  >
                    {cell.day}
                  </span>
                );
              }

              const isSelected =
                parsed !== null &&
                parsed.year === viewYear &&
                parsed.month === viewMonth &&
                parsed.day === cell.day;

              const isToday =
                todayInfo !== null &&
                todayInfo.year === viewYear &&
                todayInfo.month === viewMonth &&
                todayInfo.day === cell.day;

              return (
                <button
                  key={cell.key}
                  ref={(el) => {
                    dayButtonRefs.current[cell.day] = el;
                  }}
                  type="button"
                  onClick={() => selectDay(cell.day, false)}
                  onKeyDown={(e) => handleDayKeyDown(e, cell.day)}
                  className={`flex h-8 cursor-pointer items-center justify-center rounded-md text-[12px] transition-colors focus:outline-none focus:ring-1 focus:ring-[#18a957] ${
                    isSelected
                      ? "bg-[#18a957] font-medium text-white"
                      : isToday
                        ? "border border-[#bbf7d0] bg-[#ecfdf5] font-medium text-[#047857]"
                        : "font-normal text-[#27272a] hover:bg-[#f4f4f5]"
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Optional Time Selector for Date+Time usages */}
          {showTime && (
            <div className="mt-2.5 border-t border-[#f0f1f3] pt-2.5">
              <div className="mb-1.5 text-[11px] font-medium text-[#6b7280]">
                Time
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <SearchableSelect
                  ariaLabel="Hour"
                  value={hour12}
                  onChange={(val) =>
                    handleTimeChange(toHour24(val, meridiem), currentMinute)
                  }
                  options={HOUR_OPTIONS}
                  searchPlaceholder="Hr..."
                  advanceOnEnterSelect={false}
                  compact
                />
                <SearchableSelect
                  ariaLabel="Minute"
                  value={String(currentMinute).padStart(2, "0")}
                  onChange={(val) =>
                    handleTimeChange(currentHour24, Number(val) || 0)
                  }
                  options={MINUTE_OPTIONS}
                  searchPlaceholder="Min..."
                  advanceOnEnterSelect={false}
                  compact
                />
                <SearchableSelect
                  ariaLabel="AM or PM"
                  value={meridiem}
                  onChange={(val) =>
                    handleTimeChange(toHour24(hour12, val), currentMinute)
                  }
                  options={MERIDIEM_OPTIONS}
                  searchPlaceholder="AM/PM"
                  advanceOnEnterSelect={false}
                  compact
                />
              </div>
            </div>
          )}

          {/* Calendar Footer */}
          <div className="mt-2.5 flex items-center justify-between border-t border-[#f0f1f3] pt-2">
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setViewYear(now.getFullYear());
                setViewMonth(now.getMonth());
                setFocusedDay(now.getDate());
                onChange(
                  formatIsoDate(
                    now.getFullYear(),
                    now.getMonth(),
                    now.getDate(),
                    showTime,
                    now.getHours(),
                    now.getMinutes()
                  )
                );
                if (!showTime) {
                  setIsOpen(false);
                  triggerRef.current?.focus();
                }
              }}
              className="cursor-pointer rounded px-2 py-1 text-[11.5px] font-medium text-[#047857] hover:bg-[#ecfdf5]"
            >
              Today
            </button>

            <div className="flex items-center gap-1.5">
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange("");
                    setIsOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className="cursor-pointer rounded px-2 py-1 text-[11.5px] font-normal text-[#6b7280] hover:bg-[#f4f4f5] hover:text-[#171717]"
                >
                  Clear
                </button>
              )}
              {showTime && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    requestAnimationFrame(() =>
                      focusNextFormControl(triggerRef.current)
                    );
                  }}
                  className="cursor-pointer rounded bg-[#18a957] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-[#14904a]"
                >
                  Done
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
