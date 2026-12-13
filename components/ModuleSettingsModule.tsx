"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import { doc, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverSetDoc } from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { fetchModuleSettings } from "@/lib/settings";
import { SubMenuIcon } from "@/components/Icons";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";

type ModuleKey = "hallmark_bill";

const MODULES_LIST: Array<{
  id: ModuleKey;
  label: string;
  subtitle: string;
}> = [
  {
    id: "hallmark_bill",
    label: "Hallmark Bill",
    subtitle:
      "Default piece rate and C2 value applied automatically in Hallmarking Bill",
  },
];

export function ModuleSettingsModule() {
  const toast = useToast();

  const [selectedModule, setSelectedModule] =
    useState<ModuleKey>("hallmark_bill");
  const [rateValue, setRateValue] = useState("");
  const [c2Value, setC2Value] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const firstInputRef = useRef<HTMLInputElement>(null);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    let active = true;
    fetchModuleSettings()
      .then((res) => {
        if (!active) return;
        if (res.hasSavedHallmarkBill) {
          setRateValue(String(res.hallmarkBill.rate));
          setC2Value(String(res.hallmarkBill.c2Rate));
        }
        setIsLoading(false);
        requestAnimationFrame(() => firstInputRef.current?.focus());
      })
      .catch((err: unknown) => {
        if (!active) return;
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load module settings."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;
    const target = event.target as HTMLElement | null;
    if (!target || target.tagName === "BUTTON") return;
    if (target.id === "ms-hb-c2") return; // Final field submits form
    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSaveHallmarkBill = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (rateValue === "" || c2Value === "") {
      toast.error("Please enter both Rate Value and C2 Value.");
      return;
    }

    const parsedRate = Number(rateValue);
    const parsedC2 = Number(c2Value);

    if (
      Number.isNaN(parsedRate) ||
      Number.isNaN(parsedC2) ||
      parsedRate < 0 ||
      parsedC2 < 0
    ) {
      toast.error("Rate Value and C2 Value must be valid non-negative numbers.");
      return;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      await serverSetDoc(
        doc(db, "settings", "modules"),
        {
          hallmarkBill: {
            rate: parsedRate,
            c2Rate: parsedC2,
          },
          updatedAt: Timestamp.now(),
        },
        { merge: true },
        "settings/modules"
      );
      toast.success("Hallmark Bill module settings saved.");
      firstInputRef.current?.focus();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save module settings."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const currentModuleMeta =
    MODULES_LIST.find((m) => m.id === selectedModule) ?? MODULES_LIST[0];

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            MODULE SETTINGS
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            {currentModuleMeta.label}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/transactions/hallmarking-bill"
            className="hidden h-6.5 items-center rounded border border-white/30 bg-white/15 px-2.5 text-[11px] font-normal text-white transition-colors hover:bg-white/25 sm:inline-flex"
          >
            Open Hallmarking Bill
          </Link>
          <Link
            href="/utilities/settings"
            className="hidden h-6.5 items-center rounded border border-white/30 bg-white/15 px-2.5 text-[11px] font-normal text-white transition-colors hover:bg-white/25 sm:inline-flex"
          >
            Settings
          </Link>
          <Link
            href="/"
            className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Centered Single-Viewport Module Settings Box */}
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-4 lg:overflow-hidden">
        <div className="flex w-full max-w-[820px] flex-col overflow-hidden border border-[#71717a] bg-white shadow-xs md:h-[420px] md:flex-row">
          {/* Inner Module Sidebar */}
          <aside className="w-full shrink-0 border-b border-[#9ca3af] bg-[#d4d4d8] p-2.5 md:w-52 md:border-r md:border-b-0">
            <div className="mb-2 border-b border-[#a1a1aa] px-1.5 pb-1 text-[11px] font-medium tracking-[0.04em] text-[#27272a] uppercase">
              Modules
            </div>
            <nav aria-label="Module settings list" className="space-y-1">
              {MODULES_LIST.map((mod) => {
                const isActive = selectedModule === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => {
                      setSelectedModule(mod.id);
                      requestAnimationFrame(() =>
                        firstInputRef.current?.focus()
                      );
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                      isActive
                        ? "border-[#0284c7] bg-[#e0f2fe] font-medium text-[#0c4a6e]"
                        : "border-transparent bg-white text-[#27272a] hover:bg-[#fefce8]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <SubMenuIcon
                        name="fileText"
                        className={`h-3.5 w-3.5 ${
                          isActive ? "text-[#0284c7]" : "text-[#52525b]"
                        }`}
                      />
                      <span>{mod.label}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Right Form & Sky-Blue Footer */}
          <form
            onSubmit={handleSaveHallmarkBill}
            onKeyDown={handleFormKeyDown}
            className="flex flex-1 flex-col justify-between overflow-hidden"
          >
            <div className="flex-1 overflow-y-auto p-5">
              <div className="mb-4 border-b border-[#d4d4d8] pb-2.5">
                <h1 className="text-[13.5px] font-medium text-[#18181b]">
                  {currentModuleMeta.label}
                </h1>
                <p className="mt-0.5 text-[11.5px] text-[#52525b]">
                  {currentModuleMeta.subtitle}
                </p>
              </div>

              {isLoading ? (
                <div className="py-6 text-[12px] text-[#6b7280]">
                  Loading module settings...
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="ms-hb-rate"
                        className="text-[11.5px] font-normal text-[#18181b]"
                      >
                        Rate Value (₹ / piece)
                      </label>
                      <NumberInput
                        ref={firstInputRef}
                        id="ms-hb-rate"
                        maxDecimals={2}
                        value={rateValue}
                        onValueChange={setRateValue}
                        placeholder="e.g. 75.00"
                        disabled={isSaving}
                        className="h-7.5 border border-[#71717a] bg-[#e0fbfc] px-2 text-right text-[12px] text-[#171717] tabular-nums outline-none focus:border-[#0284c7]"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="ms-hb-c2"
                        className="text-[11.5px] font-normal text-[#18181b]"
                      >
                        C2 Value (₹ / piece)
                      </label>
                      <NumberInput
                        id="ms-hb-c2"
                        maxDecimals={2}
                        value={c2Value}
                        onValueChange={setC2Value}
                        placeholder="e.g. 50.00"
                        disabled={isSaving}
                        className="h-7.5 border border-[#71717a] bg-[#e0fbfc] px-2 text-right text-[12px] text-[#171717] tabular-nums outline-none focus:border-[#0284c7]"
                      />
                    </div>
                  </div>

                  <div className="border border-[#d4d4d8] bg-[#fefce8] px-3 py-2 text-[11.5px] text-[#3f3f46]">
                    In{" "}
                    <span className="font-medium text-[#18181b]">
                      Hallmarking Bill
                    </span>
                    , item Rate is auto-filled and locked to{" "}
                    <span className="font-medium text-[#18181b]">
                      Rate Value
                    </span>
                    . When the{" "}
                    <span className="font-medium text-[#18181b]">C2</span>{" "}
                    checkbox is ticked, Amount is set to{" "}
                    <span className="font-medium text-[#0c4a6e]">C2 Value</span>
                    ; otherwise{" "}
                    <span className="font-medium text-[#0c4a6e]">
                      Amount = (Received Pcs + Rejected Pcs) × Rate Value
                    </span>
                    .
                  </div>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#71717a] bg-[#8fd3f4] px-4 py-2">
              <button
                type="submit"
                disabled={isSaving || isLoading}
                className="inline-flex h-8 min-w-[96px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving ? "Saving..." : "Save"}
              </button>
              <Link
                href="/"
                className="inline-flex h-8 min-w-[96px] items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white"
              >
                Cancel
              </Link>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
