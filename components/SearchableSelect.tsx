"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "@/components/Icons";

export interface SelectOption {
  value: string;
  label: string;
}

export type SelectOptionInput = string | SelectOption;

interface SearchableSelectProps {
  id?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOptionInput[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  advanceOnEnterSelect?: boolean;
  allowClear?: boolean;
  compact?: boolean;
  triggerClassName?: string;
  className?: string;
  popoverClassName?: string;
}

function normalizeOptions(options: SelectOptionInput[]): SelectOption[] {
  return options.map((opt) =>
    typeof opt === "string" ? { value: opt, label: opt } : opt
  );
}

export function SearchableSelect({
  id,
  ariaLabel,
  value,
  onChange,
  options,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  emptyMessage = "No matching options",
  disabled = false,
  triggerRef,
  advanceOnEnterSelect = true,
  allowClear = false,
  compact = false,
  triggerClassName = "",
  className = "",
  popoverClassName = "",
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedQuery = useDebouncedValue(searchQuery, 100);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const internalTriggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({
    position: "fixed",
    top: -9999,
    left: -9999,
    zIndex: 9999,
  });

  const normalizedOptions = useMemo(() => normalizeOptions(options), [options]);

  const filteredOptions = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q)
    );
  }, [normalizedOptions, debouncedQuery]);

  const MAX_RENDERED_OPTIONS = 150;
  const visibleOptions = useMemo(
    () => filteredOptions.slice(0, MAX_RENDERED_OPTIONS),
    [filteredOptions]
  );

  const selectedOption = useMemo(
    () => normalizedOptions.find((opt) => opt.value === value) ?? null,
    [normalizedOptions, value]
  );

  const setMergedTriggerRef = (el: HTMLButtonElement | null) => {
    internalTriggerRef.current = el;
    if (triggerRef) {
      triggerRef.current = el;
    }
  };

  const updatePopoverPosition = useCallback(() => {
    const trigger = internalTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpwards = spaceBelow < 250 && spaceAbove > spaceBelow;
    const maxWidth = Math.min(340, window.innerWidth - 16);
    const clampedLeft = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - Math.max(rect.width, 220) - 8)
    );

    if (openUpwards) {
      setPopoverStyle({
        position: "fixed",
        left: clampedLeft,
        bottom: window.innerHeight - rect.top + 4,
        minWidth: rect.width,
        maxWidth,
        zIndex: 9999,
      });
    } else {
      setPopoverStyle({
        position: "fixed",
        left: clampedLeft,
        top: rect.bottom + 4,
        minWidth: rect.width,
        maxWidth,
        zIndex: 9999,
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    updatePopoverPosition();

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inContainer = containerRef.current?.contains(target);
      const inPopover = popoverRef.current?.contains(target);
      if (!inContainer && !inPopover) {
        setIsOpen(false);
      }
    };

    const handleReposition = () => {
      updatePopoverPosition();
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isOpen, updatePopoverPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const el = optionRefs.current[highlightedIndex];
    el?.scrollIntoView({ block: "nearest" });
  }, [highlightedIndex, isOpen]);

  const openDropdown = () => {
    if (disabled) return;
    setSearchQuery("");
    const currentIdx = normalizedOptions.findIndex((o) => o.value === value);
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
    setIsOpen(true);
  };

  const commitOption = (optionValue: string, advanceNext: boolean) => {
    onChange(optionValue);
    setIsOpen(false);
    setSearchQuery("");

    requestAnimationFrame(() => {
      if (advanceNext && advanceOnEnterSelect) {
        focusNextFormControl(internalTriggerRef.current);
      } else {
        internalTriggerRef.current?.focus();
      }
    });
  };

  const handleTriggerKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>
  ) => {
    if (disabled) return;

    if (
      event.key === "Enter" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === " "
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (isOpen) {
        setIsOpen(false);
      } else {
        openDropdown();
      }
      return;
    }

    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
    }
  };

  const handleSearchKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      setHighlightedIndex((prev) =>
        visibleOptions.length === 0
          ? 0
          : Math.min(visibleOptions.length - 1, prev + 1)
      );
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      setHighlightedIndex((prev) => Math.max(0, prev - 1));
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const chosen = visibleOptions[highlightedIndex];
      if (chosen) {
        commitOption(chosen.value, true);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      internalTriggerRef.current?.focus();
      return;
    }

    if (event.key === "Tab") {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        ref={setMergedTriggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        disabled={disabled}
        data-enter-control={advanceOnEnterSelect ? "true" : undefined}
        onClick={() => {
          if (isOpen) {
            setIsOpen(false);
          } else {
            openDropdown();
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border text-left font-normal transition-colors focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#9ca3af] ${
          compact ? "h-7 px-2 text-[12px]" : "h-8 px-2.5 text-[12.5px]"
        } ${
          isOpen
            ? "border-[#18a957] ring-1 ring-[#18a957]/20"
            : "border-[#d4d4d8] hover:border-[#a1a1aa] focus:border-[#18a957]"
        } ${triggerClassName || "bg-white"}`}
      >
        <span
          className={`truncate ${
            selectedOption ? "text-[#171717]" : "text-[#9ca3af]"
          }`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDownIcon
          className={`h-3.5 w-3.5 shrink-0 text-[#8b8d94] transition-transform duration-150 ${
            isOpen ? "rotate-180 text-[#171717]" : ""
          }`}
        />
      </button>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-popover-panel="true"
            role="listbox"
            style={popoverStyle}
            className={`w-max overflow-hidden rounded-lg border border-[#e4e4e7] bg-white shadow-[0_12px_32px_-6px_rgba(0,0,0,0.14),0_2px_6px_-1px_rgba(0,0,0,0.06)] ${popoverClassName}`}
          >
            {/* Search Bar */}
            <div className="flex items-center gap-2 border-b border-[#f0f1f3] bg-[#fafafa] px-2.5 py-1.5">
              <SearchIcon className="h-3.5 w-3.5 shrink-0 text-[#8b8d94]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setHighlightedIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-[12px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:outline-none"
              />
            </div>

            {/* Options List */}
            <div className="max-h-56 overflow-y-auto p-1">
              {allowClear && value && (
                <button
                  type="button"
                  onClick={() => commitOption("", false)}
                  className="mb-0.5 flex w-full cursor-pointer items-center justify-between rounded px-2 py-1 text-left text-[11.5px] font-normal text-[#6b7280] hover:bg-[#f5f6f8] hover:text-[#171717]"
                >
                  <span>Clear selection</span>
                </button>
              )}

              {visibleOptions.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[12px] text-[#8b8d94]">
                  {emptyMessage}
                </div>
              ) : (
                <>
                  {visibleOptions.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === highlightedIndex;
                    return (
                      <button
                        key={opt.value}
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onClick={() => commitOption(opt.value, false)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] transition-colors ${
                          isSelected
                            ? "bg-[#ecfdf5] font-medium text-[#047857]"
                            : isHighlighted
                              ? "bg-[#f4f4f5] font-normal text-[#171717]"
                              : "font-normal text-[#27272a] hover:bg-[#f5f6f8]"
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {isSelected && (
                          <CheckIcon className="h-3.5 w-3.5 shrink-0 text-[#18a957]" />
                        )}
                      </button>
                    );
                  })}
                  {filteredOptions.length > MAX_RENDERED_OPTIONS && (
                    <div className="border-t border-[#f0f1f3] px-2 py-1.5 text-center text-[11px] text-[#6b7280]">
                      Showing {MAX_RENDERED_OPTIONS} of {filteredOptions.length}{" "}
                      matches — type to narrow search
                    </div>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
