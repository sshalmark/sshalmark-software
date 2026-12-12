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
  getWebUsbApi,
  requestAndConnectBluetoothPrinter,
  requestAndConnectUsbPrinter,
  writeEscPosToPrinter,
  type ConnectedPrinterState,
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
  const [isConnecting, setIsConnecting] = useState<"usb" | "bluetooth" | null>(
    null
  );
  const [isModalOpen, setIsModalOpen] = useState(false);

  const printerRef = useRef<ConnectedPrinterState | null>(null);
  useEffect(() => {
    printerRef.current = printer;
  }, [printer]);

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

  // Listen for USB unplug events
  useEffect(() => {
    const usb = getWebUsbApi();
    if (!usb) return;

    const handleUsbDisconnect = (event: { device: unknown }) => {
      const current = printerRef.current;
      if (current?.kind === "usb" && current.device === event.device) {
        printerRef.current = null;
        setPrinter(null);
        toast.info(`${current.name} was disconnected.`);
      }
    };

    usb.addEventListener("disconnect", handleUsbDisconnect);
    return () => {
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
    try {
      await disconnectCurrent();
      const connected = await requestAndConnectUsbPrinter();
      printerRef.current = connected;
      setPrinter(connected);
      toast.success(`USB printer connected: ${connected.name}`);
      setIsModalOpen(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotFoundError") {
        toast.info("USB printer selection cancelled.");
      } else {
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to connect USB thermal printer."
        );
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
    const label = printerRef.current?.name ?? "Printer";
    await disconnectCurrent();
    toast.info(`Disconnected ${label}.`);
  }, [disconnectCurrent, toast]);

  const printEscPos = useCallback(
    async (bytes: Uint8Array): Promise<boolean> => {
      const current = printerRef.current;
      if (!current) return false;
      try {
        await writeEscPosToPrinter(current, bytes);
        return true;
      } catch (err) {
        toast.error(
          err instanceof Error
            ? `Thermal print error: ${err.message}`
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
        isConnecting,
        isModalOpen,
        openPrinterModal: () => setIsModalOpen(true),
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
