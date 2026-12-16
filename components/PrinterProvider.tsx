"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  buildEscPosTestPrintPayload,
  clearPrinterPreference,
  doesUsbDeviceMatchSaved,
  getSavedPrinterPreference,
  getWebUsbApi,
  openUsbPrinterDevice,
  reconnectSavedPrinter,
  requestAndConnectBluetoothPrinter,
  requestAndConnectUsbPrinter,
  savePrinterPreference,
  writeEscPosToPrinter,
  type ConnectedPrinterState,
  type SavedPrinterRef,
} from "@/lib/thermalPrinter";
import {
  BluetoothIcon,
  CloseIcon,
  PrintIcon,
  UsbIcon,
} from "@/components/Icons";
import { useToast } from "@/components/ToastProvider";

interface PrinterContextValue {
  connectedPrinter: { kind: "usb" | "bluetooth"; name: string } | null;
  rememberedPrinter: { kind: "usb" | "bluetooth"; name: string } | null;
  isReconnecting: boolean;
  isConnecting: "usb" | "bluetooth" | null;
  isModalOpen: boolean;
  openPrinterModal: () => void;
  closePrinterModal: () => void;
  connectUsbPrinter: () => Promise<void>;
  connectBluetoothPrinter: () => Promise<void>;
  disconnectPrinter: () => Promise<void>;
  printEscPos: (bytes: Uint8Array) => Promise<boolean>;
  sendTestPrint: () => Promise<void>;
}

const PrinterContext = createContext<PrinterContextValue | null>(null);

export function usePrinter(): PrinterContextValue {
  const ctx = useContext(PrinterContext);
  if (!ctx) {
    throw new Error("usePrinter must be used within a PrinterProvider.");
  }
  return ctx;
}

export function PrinterProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [printer, setPrinter] = useState<ConnectedPrinterState | null>(null);
  const [rememberedPrinter, setRememberedPrinter] =
    useState<SavedPrinterRef | null>(null);
  const [isConnecting, setIsConnecting] = useState<"usb" | "bluetooth" | null>(
    null
  );
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [connectionHint, setConnectionHint] = useState<string | null>(null);

  const printerRef = useRef<ConnectedPrinterState | null>(null);
  useEffect(() => {
    printerRef.current = printer;
  }, [printer]);

  // Release claimed USB interface cleanly when tab closes or refreshes
  useEffect(() => {
    const releaseUsbOnUnload = () => {
      const current = printerRef.current;
      if (current?.kind === "usb" && current.device.opened) {
        void current.device.close().catch(() => {});
      }
    };
    window.addEventListener("beforeunload", releaseUsbOnUnload);
    return () => window.removeEventListener("beforeunload", releaseUsbOnUnload);
  }, []);

  const disconnectCurrent = useCallback(async () => {
    const active = printerRef.current;
    if (!active) return;

    try {
      if (active.kind === "usb") {
        if (active.device.opened) {
          await active.device.close();
        }
      } else {
        if (active.device.gatt?.connected) {
          active.device.gatt.disconnect();
        }
      }
    } catch {
      // Ignore hardware cleanup errors on disconnect
    } finally {
      printerRef.current = null;
      setPrinter(null);
    }
  }, []);

  // Auto-reconnect previously connected thermal printer on mount
  useEffect(() => {
    const saved = getSavedPrinterPreference();
    if (!saved) return;

    let active = true;
    const startTimer = setTimeout(() => {
      if (!active) return;
      setRememberedPrinter(saved);
      setIsReconnecting(true);
      void reconnectSavedPrinter(saved)
        .then((reconnected) => {
          if (!reconnected) return;
          if (!active) {
            if (reconnected.kind === "usb" && reconnected.device.opened) {
              void reconnected.device.close().catch(() => {});
            }
            return;
          }
          printerRef.current = reconnected;
          setPrinter(reconnected);
          savePrinterPreference(reconnected);
        })
        .finally(() => {
          if (active) setIsReconnecting(false);
        });
    }, 0);

    return () => {
      active = false;
      clearTimeout(startTimer);
    };
  }, []);

  // Listen for USB plug / unplug events
  useEffect(() => {
    const usb = getWebUsbApi();
    if (!usb) return;

    const handleUsbConnect = (event: { device: unknown }) => {
      if (printerRef.current) return;
      const saved = getSavedPrinterPreference();
      if (!saved || saved.kind !== "usb") return;

      const candidate = event.device as Parameters<typeof openUsbPrinterDevice>[0];
      if (!doesUsbDeviceMatchSaved(candidate, saved)) return;

      void openUsbPrinterDevice(candidate)
        .then((reconnected) => {
          printerRef.current = reconnected;
          setPrinter(reconnected);
          setRememberedPrinter(savePrinterPreference(reconnected));
          toast.success(`USB printer reconnected: ${reconnected.name}`);
        })
        .catch(() => {
          // Ignore silent auto-reconnect failure
        });
    };

    const handleUsbDisconnect = (event: { device: unknown }) => {
      const current = printerRef.current;
      if (current?.kind === "usb" && current.device === event.device) {
        printerRef.current = null;
        setPrinter(null);
        toast.info(`${current.name} was disconnected.`);
      }
    };

    usb.addEventListener("connect", handleUsbConnect);
    usb.addEventListener("disconnect", handleUsbDisconnect);
    return () => {
      usb.removeEventListener("connect", handleUsbConnect);
      usb.removeEventListener("disconnect", handleUsbDisconnect);
    };
  }, [toast]);

  // Listen for Bluetooth GATT disconnect events
  useEffect(() => {
    if (printer?.kind !== "bluetooth") return;
    const bleDevice = printer.device;
    const printerLabel = printer.name;

    const handleBleDisconnect = () => {
      if (
        printerRef.current?.kind === "bluetooth" &&
        printerRef.current.device === bleDevice
      ) {
        printerRef.current = null;
        setPrinter(null);
        toast.info(`${printerLabel} disconnected.`);
      }
    };

    bleDevice.addEventListener("gattserverdisconnected", handleBleDisconnect);
    return () => {
      bleDevice.removeEventListener("gattserverdisconnected", handleBleDisconnect);
    };
  }, [printer, toast]);

  const connectUsbPrinter = useCallback(async () => {
    setIsConnecting("usb");
    setConnectionHint(null);
    try {
      await disconnectCurrent();
      const connected = await requestAndConnectUsbPrinter();
      printerRef.current = connected;
      setPrinter(connected);
      setRememberedPrinter(savePrinterPreference(connected));
      toast.success(`USB printer connected: ${connected.name}`);
      setIsModalOpen(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotFoundError") {
        toast.info("USB printer selection cancelled.");
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to connect USB thermal printer.";
        if (msg.toLowerCase().includes("claim")) {
          setConnectionHint(msg);
        }
        toast.error(msg);
      }
    } finally {
      setIsConnecting(null);
    }
  }, [disconnectCurrent, toast]);

  const connectBluetoothPrinter = useCallback(async () => {
    setIsConnecting("bluetooth");
    try {
      await disconnectCurrent();
      const connected = await requestAndConnectBluetoothPrinter();
      printerRef.current = connected;
      setPrinter(connected);
      setRememberedPrinter(savePrinterPreference(connected));
      toast.success(`Bluetooth printer connected: ${connected.name}`);
      setIsModalOpen(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotFoundError") {
        toast.info("Bluetooth printer selection cancelled.");
      } else {
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to connect Bluetooth thermal printer."
        );
      }
    } finally {
      setIsConnecting(null);
    }
  }, [disconnectCurrent, toast]);

  const handleDisconnectClick = useCallback(async () => {
    const label = printerRef.current?.name ?? rememberedPrinter?.name ?? "Printer";
    clearPrinterPreference();
    setRememberedPrinter(null);
    await disconnectCurrent();
    toast.info(`Disconnected ${label}.`);
  }, [disconnectCurrent, rememberedPrinter?.name, toast]);

  const handleReconnectSavedClick = useCallback(async () => {
    const saved = rememberedPrinter ?? getSavedPrinterPreference();
    if (!saved) return;
    setIsReconnecting(true);
    try {
      const reconnected = await reconnectSavedPrinter(saved);
      if (reconnected) {
        printerRef.current = reconnected;
        setPrinter(reconnected);
        setRememberedPrinter(savePrinterPreference(reconnected));
        toast.success(`Reconnected to ${reconnected.name}`);
        setIsModalOpen(false);
        return;
      }
      if (saved.kind === "usb") {
        await connectUsbPrinter();
      } else {
        await connectBluetoothPrinter();
      }
    } finally {
      setIsReconnecting(false);
    }
  }, [connectBluetoothPrinter, connectUsbPrinter, rememberedPrinter, toast]);

  const printEscPos = useCallback(
    async (bytes: Uint8Array): Promise<boolean> => {
      let current = printerRef.current;
      if (!current) {
        const saved = getSavedPrinterPreference();
        if (saved) {
          const reconnected = await reconnectSavedPrinter(saved);
          if (reconnected) {
            current = reconnected;
            printerRef.current = reconnected;
            setPrinter(reconnected);
            setRememberedPrinter(savePrinterPreference(reconnected));
          }
        }
      }

      if (!current) return false;

      try {
        await writeEscPosToPrinter(current, bytes);
        return true;
      } catch (firstErr) {
        const saved = getSavedPrinterPreference();
        if (saved) {
          const reconnected = await reconnectSavedPrinter(saved);
          if (reconnected) {
            try {
              printerRef.current = reconnected;
              setPrinter(reconnected);
              await writeEscPosToPrinter(reconnected, bytes);
              return true;
            } catch {
              // Fall through to error notification below
            }
          }
        }
        toast.error(
          firstErr instanceof Error
            ? `Thermal print error: ${firstErr.message}`
            : "Failed to write data to thermal printer."
        );
        return false;
      }
    },
    [toast]
  );

  const sendTestPrint = useCallback(async () => {
    const current = printerRef.current;
    if (!current) {
      toast.info("Connect a USB or Bluetooth thermal printer first.");
      return;
    }
    const ok = await printEscPos(buildEscPosTestPrintPayload(current.name));
    if (ok) {
      toast.success(`Test print sent to ${current.name}.`);
    }
  }, [printEscPos, toast]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsModalOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isModalOpen]);

  return (
    <PrinterContext.Provider
      value={{
        connectedPrinter: printer
          ? { kind: printer.kind, name: printer.name }
          : null,
        rememberedPrinter: rememberedPrinter
          ? { kind: rememberedPrinter.kind, name: rememberedPrinter.name }
          : null,
        isReconnecting,
        isConnecting,
        isModalOpen,
        openPrinterModal: () => {
          setConnectionHint(null);
          setIsModalOpen(true);
        },
        closePrinterModal: () => setIsModalOpen(false),
        connectUsbPrinter,
        connectBluetoothPrinter,
        disconnectPrinter: handleDisconnectClick,
        printEscPos,
        sendTestPrint,
      }}
    >
      {children}

      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Connect Thermal Printer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4 py-6 backdrop-blur-[1px]"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-xl border border-[#e4e4e7] bg-white shadow-[0_20px_50px_-12px_rgba(0,0,0,0.2)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                  <PrintIcon className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    Connect Thermal Printer
                  </h2>
                  <p className="text-[11px] font-normal text-[#6b7280]">
                    Select USB or Bluetooth for instant ESC/POS printing
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setIsModalOpen(false)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-4 p-4">
              {!printer && rememberedPrinter && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#b45309]">
                      Previous {rememberedPrinter.kind === "usb" ? "USB" : "Bluetooth"} Printer
                    </div>
                    <div className="truncate text-[12.5px] font-medium text-[#171717]">
                      {rememberedPrinter.name}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isReconnecting || isConnecting !== null}
                      onClick={() => void handleReconnectSavedClick()}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#fde68a] bg-white px-2.5 text-[11.5px] font-medium text-[#b45309] hover:bg-[#fef3c7]/40 disabled:opacity-60"
                    >
                      {isReconnecting ? "Reconnecting..." : "Reconnect"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearPrinterPreference();
                        setRememberedPrinter(null);
                        toast.info("Cleared saved printer.");
                      }}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#e4e4e7] bg-white px-2 text-[11.5px] font-normal text-[#52525b] hover:bg-[#f4f4f5]"
                    >
                      Forget
                    </button>
                  </div>
                </div>
              )}

              {printer && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#bbf7d0] bg-[#ecfdf5] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.04em] text-[#047857]">
                      <span className="h-2 w-2 rounded-full bg-[#18a957]" />
                      <span>
                        Connected via{" "}
                        {printer.kind === "usb" ? "WebUSB" : "Web Bluetooth"}
                      </span>
                    </div>
                    <div className="truncate text-[12.5px] font-medium text-[#171717]">
                      {printer.name}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void sendTestPrint()}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#bbf7d0] bg-white px-2.5 text-[11.5px] font-medium text-[#047857] hover:bg-[#f0fdf4]"
                    >
                      Test Print
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDisconnectClick()}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#fecaca] bg-white px-2.5 text-[11.5px] font-medium text-[#b91c1c] hover:bg-[#fef2f2]"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={isConnecting !== null}
                  onClick={() => void connectUsbPrinter()}
                  className="group flex cursor-pointer flex-col items-start gap-2 rounded-lg border border-[#e4e4e7] bg-[#fafafa] p-3.5 text-left transition-all hover:border-[#18a957] hover:bg-[#ecfdf5]/50 disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#dbeafe] bg-[#eff6ff] text-[#2563eb] transition-colors group-hover:border-[#bbf7d0] group-hover:bg-[#ecfdf5] group-hover:text-[#047857]">
                    <UsbIcon className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[13px] font-medium text-[#171717]">
                      {isConnecting === "usb" ? "Connecting USB..." : "USB"}
                    </div>
                    <p className="mt-0.5 text-[11px] font-normal leading-relaxed text-[#6b7280]">
                      Connect wired 58mm / 80mm thermal printer via WebUSB
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={isConnecting !== null}
                  onClick={() => void connectBluetoothPrinter()}
                  className="group flex cursor-pointer flex-col items-start gap-2 rounded-lg border border-[#e4e4e7] bg-[#fafafa] p-3.5 text-left transition-all hover:border-[#18a957] hover:bg-[#ecfdf5]/50 disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#e0e7ff] bg-[#eef2ff] text-[#4f46e5] transition-colors group-hover:border-[#bbf7d0] group-hover:bg-[#ecfdf5] group-hover:text-[#047857]">
                    <BluetoothIcon className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[13px] font-medium text-[#171717]">
                      {isConnecting === "bluetooth"
                        ? "Pairing Bluetooth..."
                        : "Bluetooth"}
                    </div>
                    <p className="mt-0.5 text-[11px] font-normal leading-relaxed text-[#6b7280]">
                      Pair wireless BLE thermal printer via Web Bluetooth
                    </p>
                  </div>
                </button>
              </div>

              {connectionHint && (
                <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2.5 text-[11.5px] leading-relaxed text-[#991b1b]">
                  <div className="font-medium text-[#7f1d1d]">
                    USB Interface Locked by Windows / Another App
                  </div>
                  <p className="mt-1">{connectionHint}</p>
                </div>
              )}

              <div className="rounded-md border border-[#f0f1f3] bg-[#fafafa] px-3 py-2 text-[11px] font-normal text-[#6b7280]">
                Note: WebUSB &amp; Web Bluetooth require Chrome or Edge over
                HTTPS (or localhost). HUID Token generation automatically prints
                2 copies once connected (or opens 80mm browser print fallback).
              </div>
            </div>
          </div>
        </div>
      )}
    </PrinterContext.Provider>
  );
}
