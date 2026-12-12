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
    subtitle: "Default piece rate and C2 value applied automatically in Hallmarking Bill",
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
    <div className="flex flex-1 flex-col bg-[#fafafa]">
      {/* Secondary Toolbar */}
      <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <Link
            href="/"
            className="text-[#6b7280] transition-colors hover:text-[#171717]"
          >
            Overview
          </Link>
          <span className="text-[#d4d4d8]">/</span>
          <span className="text-[#6b7280]">Utilities</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            Module Settings
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/transactions/hallmarking-bill"
            className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-normal text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717]"
          >
            Open Hallmarking Bill
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1040px] flex-1 flex-col gap-4 p-4 sm:p-5">
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
          {/* Card Header */}
          <div className="flex items-center gap-3 border-b border-[#e6e8eb] px-5 py-4">
            <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
              <SubMenuIcon name="settings" className="h-4 w-4" />
            </span>
            <div>
              <h1 className="text-[15px] font-medium text-[#171717]">
                Module Settings
              </h1>
              <p className="text-[12px] font-normal text-[#6b7280]">
                Configure default rates and billing rules per module
              </p>
            </div>
          </div>

          {/* Left Sidebar + Right Settings Panel */}
          <div className="flex flex-1 flex-col md:flex-row">
            {/* Inner Left Sidebar */}
            <aside className="w-full shrink-0 border-b border-[#e6e8eb] bg-[#fafafa] p-3 md:w-56 md:border-r md:border-b-0">
              <div className="mb-2 px-2 text-[11px] font-medium uppercase tracking-[0.04em] text-[#8b8d94]">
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
                      className={`flex w-full cursor-pointer items-center justify-between rounded-md px-3 py-2 text-left text-[12.5px] transition-colors ${
                        isActive
                          ? "border border-[#bbf7d0] bg-[#ecfdf5] font-medium text-[#047857]"
                          : "font-normal text-[#3f3f46] hover:bg-white hover:text-[#171717]"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <SubMenuIcon
                          name="fileText"
                          className={`h-3.5 w-3.5 ${
                            isActive ? "text-[#18a957]" : "text-[#6b7280]"
                          }`}
                        />
                        <span>{mod.label}</span>
                      </span>
                      {isActive && (
                        <span className="h-1.5 w-1.5 rounded-full bg-[#18a957]" />
                      )}
                    </button>
                  );
                })}
              </nav>
            </aside>

            {/* Right Detail Panel */}
            <div className="flex-1 p-5">
              <div className="mb-4 border-b border-[#f0f1f3] pb-3">
                <h2 className="text-[14px] font-medium text-[#171717]">
                  {currentModuleMeta.label}
                </h2>
                <p className="mt-0.5 text-[12px] font-normal text-[#6b7280]">
                  {currentModuleMeta.subtitle}
                </p>
              </div>

              {isLoading ? (
                <div className="space-y-3 py-2">
                  <div className="h-8 w-64 rounded bg-[#f4f4f5]" />
                  <div className="h-8 w-64 rounded bg-[#f4f4f5]" />
                </div>
              ) : (
                <form
                  onSubmit={handleSaveHallmarkBill}
                  onKeyDown={handleFormKeyDown}
                  className="max-w-xl space-y-4"
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="ms-hb-rate"
                        className="text-[11.5px] font-medium text-[#52525b]"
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
                        className="h-8.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="ms-hb-c2"
                        className="text-[11.5px] font-medium text-[#52525b]"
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
                        className="h-8.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3 py-2.5 text-[11.5px] text-[#52525b]">
                    In <span className="font-medium text-[#171717]">Hallmarking Bill</span>, item Rate is auto-filled and locked to{" "}
                    <span className="font-medium text-[#171717]">Rate Value</span>. When the{" "}
                    <span className="font-medium text-[#171717]">C2</span> checkbox is ticked, Amount is set to{" "}
                    <span className="font-medium text-[#047857]">C2 Value</span>; otherwise{" "}
                    <span className="font-medium text-[#047857]">
                      Amount = (Received Pcs + Rejected Pcs) × Rate Value
                    </span>.
                  </div>

                  <div className="flex justify-end border-t border-[#f0f1f3] pt-3">
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="inline-flex h-8.5 cursor-pointer items-center rounded-md bg-[#18a957] px-5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                    >
                      {isSaving ? "Saving..." : "Save"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
