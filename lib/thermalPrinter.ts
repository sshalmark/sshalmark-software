import type { BusinessInfoSettings } from "@/lib/settings";

export interface WebUsbOutEndpoint {
  endpointNumber: number;
  direction: "in" | "out";
  type: "bulk" | "interrupt" | "isochronous";
}

export interface WebUsbAlternateInterface {
  alternateSetting?: number;
  interfaceClass: number;
  endpoints: WebUsbOutEndpoint[];
}

export interface WebUsbInterface {
  interfaceNumber: number;
  alternate: WebUsbAlternateInterface;
  alternates: WebUsbAlternateInterface[];
}

export interface WebUsbConfiguration {
  interfaces: WebUsbInterface[];
}

export interface WebUsbDevice {
  vendorId?: number;
  productId?: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: WebUsbConfiguration | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  selectAlternateInterface?(
    interfaceNumber: number,
    alternateSetting: number
  ): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  transferOut(
    endpointNumber: number,
    data: BufferSource
  ): Promise<{ status: string; bytesWritten: number }>;
}

export interface WebUsbNavigator {
  getDevices(): Promise<WebUsbDevice[]>;
  requestDevice(options: {
    filters: Array<{
      vendorId?: number;
      productId?: number;
      classCode?: number;
    }>;
  }): Promise<WebUsbDevice>;
  addEventListener(
    type: "connect" | "disconnect",
    listener: (event: { device: WebUsbDevice }) => void
  ): void;
  removeEventListener(
    type: "connect" | "disconnect",
    listener: (event: { device: WebUsbDevice }) => void
  ): void;
}

export interface WebBleCharacteristic {
  uuid: string;
  properties: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValue(value: BufferSource): Promise<void>;
}

export interface WebBleService {
  uuid: string;
  getCharacteristics(): Promise<WebBleCharacteristic[]>;
}

export interface WebBleGattServer {
  connected: boolean;
  connect(): Promise<WebBleGattServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<WebBleService[]>;
}

export interface WebBleDevice {
  id: string;
  name?: string;
  gatt?: WebBleGattServer;
  addEventListener(type: "gattserverdisconnected", listener: () => void): void;
  removeEventListener(type: "gattserverdisconnected", listener: () => void): void;
}

export interface WebBleNavigator {
  getDevices?(): Promise<WebBleDevice[]>;
  requestDevice(options: {
    acceptAllDevices?: boolean;
    filters?: Array<{ services?: string[]; namePrefix?: string }>;
    optionalServices?: string[];
  }): Promise<WebBleDevice>;
}

export type SavedPrinterRef =
  | {
      kind: "usb";
      name: string;
      vendorId?: number;
      productId?: number;
      serialNumber?: string;
    }
  | {
      kind: "bluetooth";
      name: string;
      id: string;
    };

export type ConnectedPrinterState =
  | {
      kind: "usb";
      name: string;
      device: WebUsbDevice;
      interfaceNumber: number;
      endpointNumber: number;
    }
  | {
      kind: "bluetooth";
      name: string;
      device: WebBleDevice;
      characteristic: WebBleCharacteristic;
    };

export interface PrintableHuidToken {
  billNo: string;
  tokenDate: string;
  customerName: string;
  licenceNo: string;
  noOfItems: number;
  totalWeight: number;
  boxNo: string;
  delivery: boolean;
  createdAtMs?: number;
}

// Common GATT service & characteristic UUIDs used by 58mm/80mm BLE ESC/POS printers
const KNOWN_BLE_PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000ae30-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
];

const PREFERRED_BLE_CHAR_PREFIXES = [
  "00002af1",
  "49535343-8841",
  "0000ff02",
  "bef8d6c9",
  "0000ffe1",
  "0000ae01",
];

export function getWebUsbApi(): WebUsbNavigator | null {
  if (typeof navigator === "undefined" || !("usb" in navigator)) return null;
  return (navigator as unknown as { usb: WebUsbNavigator }).usb;
}

export function getWebBluetoothApi(): WebBleNavigator | null {
  if (typeof navigator === "undefined" || !("bluetooth" in navigator)) return null;
  return (navigator as unknown as { bluetooth: WebBleNavigator }).bluetooth;
}

const SAVED_PRINTER_STORAGE_KEY = "ss_halmark_saved_printer";

export function getSavedPrinterPreference(): SavedPrinterRef | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SAVED_PRINTER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedPrinterRef>;
    if (parsed.kind === "usb" && typeof parsed.name === "string") {
      return {
        kind: "usb",
        name: parsed.name,
        vendorId: typeof parsed.vendorId === "number" ? parsed.vendorId : undefined,
        productId:
          typeof parsed.productId === "number" ? parsed.productId : undefined,
        serialNumber:
          typeof parsed.serialNumber === "string"
            ? parsed.serialNumber
            : undefined,
      };
    }
    if (
      parsed.kind === "bluetooth" &&
      typeof parsed.id === "string" &&
      typeof parsed.name === "string"
    ) {
      return {
        kind: "bluetooth",
        id: parsed.id,
        name: parsed.name,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePrinterPreference(
  connected: ConnectedPrinterState
): SavedPrinterRef {
  const saved: SavedPrinterRef =
    connected.kind === "usb"
      ? {
          kind: "usb",
          name: connected.name,
          vendorId: connected.device.vendorId,
          productId: connected.device.productId,
          serialNumber: connected.device.serialNumber || undefined,
        }
      : {
          kind: "bluetooth",
          name: connected.name,
          id: connected.device.id,
        };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        SAVED_PRINTER_STORAGE_KEY,
        JSON.stringify(saved)
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return saved;
}

export function clearPrinterPreference(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SAVED_PRINTER_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function openUsbPrinterDevice(
  device: WebUsbDevice
): Promise<ConnectedPrinterState> {
  if (!device.opened) {
    await device.open();
  }

  if (device.configuration === null) {
    await device.selectConfiguration(1);
  }

  const config = device.configuration;
  if (!config || config.interfaces.length === 0) {
    throw new Error("No USB interfaces exposed by selected printer.");
  }

  // Collect all candidate interfaces/alternates that expose an OUT endpoint,
  // prioritizing USB Printer Class (7) before vendor-specific/serial interfaces.
  interface UsbCandidate {
    interfaceNumber: number;
    currentAltSetting: number;
    targetAltSetting: number;
    interfaceClass: number;
    endpointNumber: number;
  }

  const candidates: UsbCandidate[] = [];
  for (const iface of config.interfaces) {
    const alts =
      iface.alternates && iface.alternates.length > 0
        ? iface.alternates
        : [iface.alternate];

    for (const alt of alts) {
      const outEp = alt.endpoints.find((ep) => ep.direction === "out");
      if (!outEp) continue;
      candidates.push({
        interfaceNumber: iface.interfaceNumber,
        currentAltSetting: iface.alternate.alternateSetting ?? 0,
        targetAltSetting: alt.alternateSetting ?? 0,
        interfaceClass: alt.interfaceClass,
        endpointNumber: outEp.endpointNumber,
      });
    }
  }

  if (candidates.length === 0) {
    if (device.opened) {
      await device.close().catch(() => {});
    }
    throw new Error(
      "Could not find a printable USB OUT endpoint on this device."
    );
  }

  candidates.sort((a, b) => {
    const aIsPrinter = a.interfaceClass === 7 ? 0 : 1;
    const bIsPrinter = b.interfaceClass === 7 ? 0 : 1;
    return aIsPrinter - bIsPrinter;
  });

  let claimed: UsbCandidate | null = null;
  let lastClaimError: unknown = null;

  for (const candidate of candidates) {
    try {
      await device.claimInterface(candidate.interfaceNumber);
      if (
        candidate.targetAltSetting !== candidate.currentAltSetting &&
        typeof device.selectAlternateInterface === "function"
      ) {
        await device.selectAlternateInterface(
          candidate.interfaceNumber,
          candidate.targetAltSetting
        );
      }
      claimed = candidate;
      break;
    } catch (err) {
      lastClaimError = err;
    }
  }

  if (!claimed) {
    if (device.opened) {
      await device.close().catch(() => {});
    }
    const rawMsg =
      lastClaimError instanceof Error
        ? lastClaimError.message
        : String(lastClaimError ?? "");
    if (rawMsg.toLowerCase().includes("claim")) {
      throw new Error(
        "Unable to claim USB printer interface: Windows USB Print driver (usbprint.sys) or another tab/app is holding the printer. Close other tabs/POS apps, use Browser Print (keep WebUSB disconnected), or switch the USB driver to WinUSB with Zadig for direct WebUSB."
      );
    }
    throw lastClaimError instanceof Error
      ? lastClaimError
      : new Error("Failed to claim USB printer interface.");
  }

  const label =
    [device.manufacturerName, device.productName]
      .filter(Boolean)
      .join(" ")
      .trim() || "USB Thermal Printer";

  return {
    kind: "usb",
    name: label,
    device,
    interfaceNumber: claimed.interfaceNumber,
    endpointNumber: claimed.endpointNumber,
  };
}

export async function openBluetoothPrinterDevice(
  device: WebBleDevice
): Promise<ConnectedPrinterState> {
  if (!device.gatt) {
    throw new Error("Selected Bluetooth device does not support GATT.");
  }

  const server = device.gatt.connected
    ? device.gatt
    : await device.gatt.connect();
  const services = await server.getPrimaryServices();

  let selectedChar: WebBleCharacteristic | null = null;
  let fallbackChar: WebBleCharacteristic | null = null;

  for (const service of services) {
    const chars = await service.getCharacteristics();
    for (const ch of chars) {
      const canWrite =
        Boolean(ch.properties.writeWithoutResponse) ||
        Boolean(ch.properties.write);
      if (!canWrite) continue;

      const uuidLower = ch.uuid.toLowerCase();
      if (PREFERRED_BLE_CHAR_PREFIXES.some((p) => uuidLower.startsWith(p))) {
        selectedChar = ch;
        break;
      }
      if (!fallbackChar) {
        fallbackChar = ch;
      }
    }
    if (selectedChar) break;
  }

  const characteristic = selectedChar ?? fallbackChar;
  if (!characteristic) {
    server.disconnect();
    throw new Error(
      "No writable thermal print GATT characteristic found on this Bluetooth device."
    );
  }

  return {
    kind: "bluetooth",
    name: device.name?.trim() || "Bluetooth Thermal Printer",
    device,
    characteristic,
  };
}

export async function requestAndConnectUsbPrinter(): Promise<ConnectedPrinterState> {
  const usb = getWebUsbApi();
  if (!usb) {
    throw new Error(
      "WebUSB is not supported in this browser. Use Chrome or Edge over HTTPS / localhost."
    );
  }

  const device = await usb.requestDevice({ filters: [] });
  return openUsbPrinterDevice(device);
}

export async function requestAndConnectBluetoothPrinter(): Promise<ConnectedPrinterState> {
  const bluetooth = getWebBluetoothApi();
  if (!bluetooth) {
    throw new Error(
      "Web Bluetooth is not supported in this browser. Use Chrome or Edge over HTTPS / localhost."
    );
  }

  const device = await bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: KNOWN_BLE_PRINTER_SERVICES,
  });

  return openBluetoothPrinterDevice(device);
}

export function doesUsbDeviceMatchSaved(
  device: WebUsbDevice,
  saved: Extract<SavedPrinterRef, { kind: "usb" }>
): boolean {
  if (saved.serialNumber && device.serialNumber) {
    return device.serialNumber === saved.serialNumber;
  }
  if (
    typeof saved.vendorId === "number" &&
    typeof saved.productId === "number" &&
    typeof device.vendorId === "number" &&
    typeof device.productId === "number"
  ) {
    return (
      device.vendorId === saved.vendorId &&
      device.productId === saved.productId
    );
  }
  const label = [device.manufacturerName, device.productName]
    .filter(Boolean)
    .join(" ")
    .trim();
  return Boolean(label && label === saved.name);
}

export async function reconnectSavedPrinter(
  saved: SavedPrinterRef
): Promise<ConnectedPrinterState | null> {
  if (saved.kind === "usb") {
    const usb = getWebUsbApi();
    if (!usb || typeof usb.getDevices !== "function") return null;
    try {
      const devices = await usb.getDevices();
      if (devices.length === 0) return null;
      const matched =
        devices.find((d) => doesUsbDeviceMatchSaved(d, saved)) ??
        (devices.length === 1 ? devices[0] : undefined);
      if (!matched) return null;
      return await openUsbPrinterDevice(matched);
    } catch {
      return null;
    }
  }

  const bluetooth = getWebBluetoothApi();
  if (!bluetooth || typeof bluetooth.getDevices !== "function") return null;
  try {
    const devices = await bluetooth.getDevices();
    if (devices.length === 0) return null;
    const matched =
      devices.find((d) => d.id === saved.id) ??
      devices.find((d) => d.name?.trim() === saved.name) ??
      (devices.length === 1 ? devices[0] : undefined);
    if (!matched) return null;

    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), 4500)
    );
    return await Promise.race([
      openBluetoothPrinterDevice(matched).catch(() => null),
      timeoutPromise,
    ]);
  } catch {
    return null;
  }
}

export async function writeEscPosToPrinter(
  printer: ConnectedPrinterState,
  data: Uint8Array
): Promise<void> {
  if (printer.kind === "usb") {
    const chunkSize = 4096;
    for (let offset = 0; offset < data.length; offset += chunkSize) {
      const slice = data.slice(offset, offset + chunkSize);
      const buffer = slice.buffer.slice(
        slice.byteOffset,
        slice.byteOffset + slice.byteLength
      );
      await printer.device.transferOut(printer.endpointNumber, buffer);
    }
    return;
  }

  if (!printer.device.gatt?.connected) {
    await printer.device.gatt?.connect();
  }

  // Keep BLE MTU payload conservative (20 bytes safe across all BLE thermal printers)
  const bleChunkSize = 20;
  for (let offset = 0; offset < data.length; offset += bleChunkSize) {
    const slice = data.slice(offset, offset + bleChunkSize);
    const buffer = slice.buffer.slice(
      slice.byteOffset,
      slice.byteOffset + slice.byteLength
    );
    if (
      printer.characteristic.properties.writeWithoutResponse &&
      typeof printer.characteristic.writeValueWithoutResponse === "function"
    ) {
      await printer.characteristic.writeValueWithoutResponse(buffer);
    } else {
      await printer.characteristic.writeValue(buffer);
    }
    await new Promise((resolve) => setTimeout(resolve, 12));
  }
}

function encodeAscii(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (code === 0x0a) {
      bytes.push(0x0a);
    } else {
      bytes.push(0x20);
    }
  }
  return bytes;
}

function padTwoCols(left: string, right: string, width = 42): string {
  const l = left.trimEnd();
  const r = right.trimStart();
  if (l.length + r.length + 1 <= width) {
    return `${l}${" ".repeat(width - l.length - r.length)}${r}`;
  }
  return `${l.slice(0, Math.max(1, width - r.length - 1))} ${r}`;
}

export function formatTokenDateDisplay(isoDate: string): string {
  if (!isoDate) return "";
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = String(dateObj.getDate()).padStart(2, "0");
  const monthNames = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${day}-${monthNames[dateObj.getMonth()]}-${dateObj.getFullYear()}`;
}

export function formatTokenTimeDisplay(timestampMs?: number): string {
  const dateObj = timestampMs ? new Date(timestampMs) : new Date();
  let hours = dateObj.getHours();
  const minutes = String(dateObj.getMinutes()).padStart(2, "0");
  const seconds = String(dateObj.getSeconds()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${String(hours).padStart(2, "0")}:${minutes}:${seconds} ${ampm}`;
}

async function imageUrlToEscPosRaster(logoUrl: string): Promise<number[]> {
  if (!logoUrl || typeof document === "undefined") return [];
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Logo load failed"));
      el.src = logoUrl;
    });

    const targetWidth = 88; // divisible by 8, compact monochrome thermal logo
    const scale = targetWidth / Math.max(1, img.width);
    const height = Math.max(16, Math.min(88, Math.round(img.height * scale)));
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetWidth, height);
    ctx.drawImage(img, 0, 0, targetWidth, height);

    const imageData = ctx.getImageData(0, 0, targetWidth, height).data;
    const widthBytes = targetWidth / 8;
    const raster: number[] = [
      0x1b,
      0x61,
      0x01, // Center align logo
      0x1d,
      0x76,
      0x30,
      0x00,
      widthBytes & 0xff,
      (widthBytes >> 8) & 0xff,
      height & 0xff,
      (height >> 8) & 0xff,
    ];

    for (let y = 0; y < height; y += 1) {
      for (let bx = 0; bx < widthBytes; bx += 1) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit += 1) {
          const x = bx * 8 + bit;
          const idx = (y * targetWidth + x) * 4;
          const r = imageData[idx];
          const g = imageData[idx + 1];
          const b = imageData[idx + 2];
          const alpha = imageData[idx + 3];
          const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
          const isBlack = alpha > 80 && luminance < 165;
          if (isBlack) {
            byteVal |= 1 << (7 - bit);
          }
        }
        raster.push(byteVal);
      }
    }

    raster.push(0x0a);
    return raster;
  } catch {
    return [];
  }
}

export async function buildHuidTokenEscPosPayload(
  token: PrintableHuidToken,
  businessInfo: BusinessInfoSettings,
  copies = 2
): Promise<Uint8Array> {
  const LINE_WIDTH = 42;
  const singleRule = `${"-".repeat(LINE_WIDTH)}\n`;
  const doubleRule = `${"=".repeat(LINE_WIDTH)}\n`;

  const title = (businessInfo.companyName || "SSAHC TEST CERTIFICATE")
    .trim()
    .toUpperCase();
  const phone = businessInfo.phone?.trim();
  const formattedDate = formatTokenDateDisplay(token.tokenDate);
  const formattedTime = formatTokenTimeDisplay(token.createdAtMs);
  const logoBytes = await imageUrlToEscPosRaster(businessInfo.logoUrl);

  const bytes: number[] = [];
  const pushText = (txt: string) => bytes.push(...encodeAscii(txt));
  const pushCmd = (...cmd: number[]) => bytes.push(...cmd);

  const totalCopies = Math.max(1, copies);
  for (let c = 0; c < totalCopies; c += 1) {
    // Initialize printer + normal font
    pushCmd(0x1b, 0x40);

    if (logoBytes.length > 0) {
      bytes.push(...logoBytes);
    }

    // Centered Header Block matching photo
    pushCmd(0x1b, 0x61, 0x01); // Center
    pushCmd(0x1b, 0x45, 0x01); // Bold ON
    pushText(`${title}\n`);
    pushCmd(0x1b, 0x45, 0x00); // Bold OFF
    if (phone) {
      pushText(`Phone: ${phone}\n`);
    }
    pushCmd(0x1b, 0x2d, 0x01); // Underline ON
    pushCmd(0x1b, 0x45, 0x01); // Bold ON
    pushText("FOR HUID TOKEN\n");
    pushCmd(0x1b, 0x45, 0x00); // Bold OFF
    pushCmd(0x1b, 0x2d, 0x00); // Underline OFF

    pushCmd(0x1b, 0x61, 0x00); // Left align
    pushText(singleRule);

    // Date right-aligned
    pushCmd(0x1b, 0x61, 0x02); // Right align
    pushText(`DATE: ${formattedDate}\n`);

    // Token No + Time row
    pushCmd(0x1b, 0x61, 0x00); // Left align
    pushCmd(0x1b, 0x45, 0x01); // Bold ON
    pushText(padTwoCols(`Token No: ${token.billNo}`, formattedTime, LINE_WIDTH) + "\n");
    pushCmd(0x1b, 0x45, 0x00); // Bold OFF

    pushText(doubleRule);

    // Customer & BIS Licence
    pushCmd(0x1b, 0x45, 0x01);
    pushText(`Customer :    ${token.customerName.toUpperCase()}\n`);
    pushCmd(0x1b, 0x45, 0x00);
    if (token.licenceNo) {
      pushText(`BIS Licence : ${token.licenceNo}\n`);
    }

    pushText(singleRule);

    // Items, Weight, Box No
    pushText(`Tot.Pcs :      ${token.noOfItems}\n`);
    pushText(`Tot. Weight :  ${Number(token.totalWeight || 0).toFixed(2)}\n`);
    pushText(`Box No :       ${token.boxNo || "-"}\n`);
    if (token.delivery) {
      pushText(`Delivery :     Yes\n`);
    }

    pushText(doubleRule);

    // Feed & partial cut per copy
    pushCmd(0x1b, 0x64, 0x04); // Feed 4 lines
    pushCmd(0x1d, 0x56, 0x42, 0x00); // Partial cut (GS V 66 0)
  }

  return new Uint8Array(bytes);
}

export function buildEscPosTestPrintPayload(printerName: string): Uint8Array {
  const bytes: number[] = [];
  const pushText = (txt: string) => bytes.push(...encodeAscii(txt));
  const pushCmd = (...cmd: number[]) => bytes.push(...cmd);

  pushCmd(0x1b, 0x40);
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushText("SS HALMARK\n");
  pushCmd(0x1b, 0x45, 0x00);
  pushText("Thermal Printer Connected\n");
  pushText(`Device: ${printerName}\n`);
  pushText("--------------------------------\n");
  pushText("ESC/POS Connection Verified\n");
  pushCmd(0x1b, 0x64, 0x04);
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(bytes);
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function openBrowserHuidThermalPrint(
  token: PrintableHuidToken,
  businessInfo: BusinessInfoSettings,
  copies = 2
): void {
  if (typeof document === "undefined") return;

  const title = escapeHtml(
    (businessInfo.companyName || "SSAHC TEST CERTIFICATE").trim().toUpperCase()
  );
  const phone = escapeHtml(businessInfo.phone?.trim() || "");
  const formattedDate = escapeHtml(formatTokenDateDisplay(token.tokenDate));
  const formattedTime = escapeHtml(formatTokenTimeDisplay(token.createdAtMs));
  const billNo = escapeHtml(token.billNo);
  const customerName = escapeHtml(token.customerName.toUpperCase());
  const licenceNo = escapeHtml(token.licenceNo || "—");
  const totPcs = String(token.noOfItems ?? 0);
  const totWeight = Number(token.totalWeight || 0).toFixed(2);
  const boxNo = escapeHtml(token.boxNo || "—");
  const logoHtml = businessInfo.logoUrl
    ? `<img src="${escapeHtml(businessInfo.logoUrl)}" alt="Logo" class="logo" />`
    : `<div class="logo-fallback">SS</div>`;

  const copyBlock = `
    <div class="slip">
      <div class="header-row">
        <div class="logo-wrap">${logoHtml}</div>
        <div class="title-wrap">
          <div class="company">${title}</div>
          ${phone ? `<div class="phone">Phone: ${phone}</div>` : ""}
          <div class="subtitle">FOR HUID TOKEN</div>
        </div>
      </div>

      <div class="rule-single"></div>

      <div class="date-row">DATE: ${formattedDate}</div>
      <div class="token-row">
        <span class="token-no">Token No: &nbsp;<strong>${billNo}</strong></span>
        <span class="time-val">${formattedTime}</span>
      </div>

      <div class="rule-double"></div>

      <div class="meta-row">
        <span class="meta-label">Customer :</span>
        <span class="meta-val strong">${customerName}</span>
      </div>
      <div class="meta-row">
        <span class="meta-label">BIS Licence :</span>
        <span class="meta-val">${licenceNo}</span>
      </div>

      <div class="rule-single"></div>

      <div class="detail-row">
        <span class="detail-label">Tot.Pcs :</span>
        <span class="detail-val">${totPcs}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Tot. Weight :</span>
        <span class="detail-val">${totWeight}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Box No :</span>
        <span class="detail-val">${boxNo}</span>
      </div>
      ${
        token.delivery
          ? `<div class="detail-row"><span class="detail-label">Delivery :</span><span class="detail-val">Yes</span></div>`
          : ""
      }

      <div class="rule-double" style="margin-top: 8px;"></div>
    </div>
  `;

  const slipsHtml = Array.from({ length: Math.max(1, copies) })
    .map((_, idx) =>
      idx === 0
        ? copyBlock
        : `<div class="cut-gap"></div>${copyBlock}`
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>HUID Token ${billNo}</title>
<style>
  @page {
    size: 80mm auto;
    margin: 3mm 4mm;
  }
  * {
    box-sizing: border-box;
    font-family: Arial, Helvetica, sans-serif;
    color: #111;
  }
  body {
    margin: 0;
    padding: 0;
    width: 72mm;
    background: #fff;
  }
  .slip {
    padding: 4px 2px 6px;
  }
  .cut-gap {
    margin: 12px 0;
    border-top: 1px dashed #999;
    page-break-before: always;
  }
  .header-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 5px;
  }
  .logo-wrap {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .logo {
    max-width: 44px;
    max-height: 44px;
    object-fit: contain;
  }
  .logo-fallback {
    width: 38px;
    height: 38px;
    border: 1.5px solid #222;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    font-weight: 700;
  }
  .title-wrap {
    flex: 1;
    text-align: center;
  }
  .company {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.2;
  }
  .phone {
    font-size: 11px;
    margin-top: 1px;
  }
  .subtitle {
    display: inline-block;
    font-size: 11.5px;
    font-weight: 700;
    text-decoration: underline;
    margin-top: 2px;
  }
  .rule-single {
    border-top: 1px solid #333;
    margin: 4px 0;
  }
  .rule-double {
    border-top: 3px double #222;
    margin: 4px 0;
  }
  .date-row {
    text-align: right;
    font-size: 11px;
    margin-bottom: 2px;
  }
  .token-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    font-size: 13px;
    margin: 2px 0 4px;
  }
  .token-no strong {
    font-size: 16px;
  }
  .time-val {
    font-size: 11px;
  }
  .meta-row,
  .detail-row {
    display: flex;
    align-items: baseline;
    font-size: 11.5px;
    line-height: 1.45;
  }
  .meta-label,
  .detail-label {
    width: 96px;
    flex-shrink: 0;
  }
  .meta-val.strong {
    font-weight: 700;
  }
</style>
</head>
<body>
${slipsHtml}
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const docRef = iframe.contentWindow?.document;
  if (!docRef || !iframe.contentWindow) {
    iframe.remove();
    return;
  }

  docRef.open();
  docRef.write(html);
  docRef.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        iframe.remove();
      }, 1500);
    }
  };

  setTimeout(triggerPrint, 250);
}

export interface PrintableCashBill {
  billNo: string;
  billDate: string;
  customerName: string;
  cell: string;
  seal: string;
  paymentType: "Cash" | "Credit" | "Delivery";
  delivered?: boolean;
  logoEnabled?: boolean;
  logoLabel?: string;
  testingEnabled?: boolean;
  noOfItems: number;
  totalWeight: number;
  cardOrPaper: string;
  noOfLogos: number;
  boxNo: string;
  grossAmount: number;
  discount: number;
  finalAmount: number;
  narration: string;
  inWords: string;
  createdAtMs?: number;
}

export async function buildCashBillEscPosPayload(
  bill: PrintableCashBill,
  businessInfo: BusinessInfoSettings
): Promise<Uint8Array> {
  const LINE_WIDTH = 42;
  const singleRule = `${"-".repeat(LINE_WIDTH)}\n`;
  const doubleRule = `${"=".repeat(LINE_WIDTH)}\n`;

  const title = (businessInfo.companyName || "SSAHC TEST CERTIFICATE")
    .trim()
    .toUpperCase();
  const phone = businessInfo.phone?.trim();
  const formattedDate = formatTokenDateDisplay(bill.billDate);
  const formattedTime = formatTokenTimeDisplay(bill.createdAtMs);
  const logoBytes = await imageUrlToEscPosRaster(businessInfo.logoUrl);

  const cardsVal = bill.cardOrPaper?.trim() || "0";
  const weightStr = Number(bill.totalWeight || 0).toFixed(3);
  const pcsStr = String(bill.noOfItems ?? 0);
  const logosStr = String(bill.noOfLogos ?? 0);
  const boxStr = bill.boxNo?.trim() || "-";
  const sealStr = bill.seal?.trim() || "-";
  const logoLabelStr = bill.logoLabel?.trim() || "";
  const isTesting = Boolean(bill.testingEnabled);
  const paymentLabel = bill.delivered
    ? `${bill.paymentType} (Delivered)`
    : bill.paymentType;

  const bytes: number[] = [];
  const pushText = (txt: string) => bytes.push(...encodeAscii(txt));
  const pushCmd = (...cmd: number[]) => bytes.push(...cmd);

  const appendSharedHeaderAndBody = () => {
    pushCmd(0x1b, 0x40); // Initialize printer

    if (logoBytes.length > 0) {
      bytes.push(...logoBytes);
    }

    pushCmd(0x1b, 0x61, 0x01); // Center
    pushCmd(0x1b, 0x45, 0x01); // Bold ON
    pushText(`${title}\n`);
    pushCmd(0x1b, 0x45, 0x00);
    if (phone) {
      pushText(`Phone: ${phone}\n`);
    }
    pushCmd(0x1b, 0x2d, 0x01); // Underline ON
    pushCmd(0x1b, 0x45, 0x01);
    pushText(isTesting ? "FOR TESTING\n" : "CASH BILL\n");
    pushCmd(0x1b, 0x45, 0x00);
    pushCmd(0x1b, 0x2d, 0x00);

    pushCmd(0x1b, 0x61, 0x00); // Left align
    pushText(singleRule);

    pushCmd(0x1b, 0x61, 0x02); // Right align
    pushText(`DATE: ${formattedDate}\n`);

    pushCmd(0x1b, 0x61, 0x00);
    pushCmd(0x1b, 0x45, 0x01);
    pushText(padTwoCols(`Bill No : ${bill.billNo}`, formattedTime, LINE_WIDTH) + "\n");
    pushCmd(0x1b, 0x45, 0x00);

    pushText(doubleRule);

    pushCmd(0x1b, 0x45, 0x01);
    pushText(`Customer : ${bill.customerName.toUpperCase()}\n`);
    pushCmd(0x1b, 0x45, 0x00);
    pushText(padTwoCols("Phone :", bill.cell || "-", LINE_WIDTH) + "\n");

    pushText(singleRule);

    pushText(
      padTwoCols(`Tot. Weight : ${weightStr}`, `Tot.Pcs : ${pcsStr}`, LINE_WIDTH) +
        "\n"
    );
    pushText(
      padTwoCols(`No of Cards : ${cardsVal}`, `Logo : ${logosStr}`, LINE_WIDTH) +
        "\n"
    );
    pushText(
      padTwoCols(`Box No : ${boxStr}`, `Seal :- ${sealStr}`, LINE_WIDTH) + "\n"
    );
    if (logoLabelStr) {
      pushText(`Logo Label : ${logoLabelStr}\n`);
    }
    if (isTesting) {
      pushCmd(0x1b, 0x45, 0x01);
      pushText("Testing : YES\n");
      pushCmd(0x1b, 0x45, 0x00);
    }

    pushText(doubleRule);
  };

  // 1. TOP COPY — CUSTOMER SLIP
  appendSharedHeaderAndBody();
  pushCmd(0x1b, 0x45, 0x01);
  pushText(`${paymentLabel}\n`);
  pushCmd(0x1b, 0x45, 0x00);
  pushCmd(0x1b, 0x64, 0x04); // Feed 4 lines
  pushCmd(0x1d, 0x56, 0x42, 0x00); // Partial cut between Customer and Office slips

  // 2. BOTTOM COPY — OFFICE SLIP
  appendSharedHeaderAndBody();
  pushText(
    padTwoCols(
      paymentLabel,
      `Gross Amount: ${Number(bill.grossAmount || 0).toFixed(2)}`,
      LINE_WIDTH
    ) + "\n"
  );
  pushText(
    padTwoCols(
      "",
      `Discount    : ${Number(bill.discount || 0).toFixed(2)}`,
      LINE_WIDTH
    ) + "\n"
  );
  pushText(padTwoCols("", "------------------------", LINE_WIDTH) + "\n");
  pushCmd(0x1b, 0x45, 0x01);
  pushText(
    padTwoCols(
      "",
      `Net Amount  : ${Number(bill.finalAmount || 0).toFixed(2)}`,
      LINE_WIDTH
    ) + "\n"
  );
  pushCmd(0x1b, 0x45, 0x00);

  pushText(singleRule);
  if (bill.inWords) {
    pushText(`In Words: ${bill.inWords}\n`);
  }
  pushText(`Note :- ${bill.narration || "-"}\n`);
  pushText("\n");
  pushCmd(0x1b, 0x45, 0x01);
  pushText("R&D               XRF               Laser\n");
  pushCmd(0x1b, 0x45, 0x00);
  pushCmd(0x1b, 0x64, 0x04); // Feed 4 lines
  pushCmd(0x1d, 0x56, 0x42, 0x00); // Partial cut

  return new Uint8Array(bytes);
}

export function openBrowserCashBillThermalPrint(
  bill: PrintableCashBill,
  businessInfo: BusinessInfoSettings
): void {
  if (typeof document === "undefined") return;

  const title = escapeHtml(
    (businessInfo.companyName || "SSAHC TEST CERTIFICATE").trim().toUpperCase()
  );
  const phone = escapeHtml(businessInfo.phone?.trim() || "");
  const formattedDate = escapeHtml(formatTokenDateDisplay(bill.billDate));
  const formattedTime = escapeHtml(formatTokenTimeDisplay(bill.createdAtMs));
  const billNo = escapeHtml(bill.billNo);
  const customerName = escapeHtml(bill.customerName.toUpperCase());
  const customerPhone = escapeHtml(bill.cell || "—");
  const weightStr = Number(bill.totalWeight || 0).toFixed(3);
  const pcsStr = String(bill.noOfItems ?? 0);
  const cardsVal = escapeHtml(bill.cardOrPaper?.trim() || "0");
  const logosStr = String(bill.noOfLogos ?? 0);
  const boxStr = escapeHtml(bill.boxNo?.trim() || "—");
  const sealStr = escapeHtml(bill.seal?.trim() || "—");
  const logoLabelStr = escapeHtml(bill.logoLabel?.trim() || "");
  const isTesting = Boolean(bill.testingEnabled);
  const paymentType = escapeHtml(bill.paymentType);
  const deliveredTag = bill.delivered
    ? `<span class="delivered-pill">Delivered</span>`
    : "";
  const grossStr = Number(bill.grossAmount || 0).toFixed(2);
  const discStr = Number(bill.discount || 0).toFixed(2);
  const netStr = Number(bill.finalAmount || 0).toFixed(2);
  const inWords = escapeHtml(bill.inWords || "");
  const narration = escapeHtml(bill.narration || "");
  const logoHtml = businessInfo.logoUrl
    ? `<img src="${escapeHtml(businessInfo.logoUrl)}" alt="Logo" class="logo" />`
    : `<div class="logo-fallback">SS</div>`;

  const sharedTop = `
    <div class="header-row">
      <div class="logo-wrap">${logoHtml}</div>
      <div class="title-wrap">
        <div class="company">${title}</div>
        ${phone ? `<div class="phone">Phone: ${phone}</div>` : ""}
        <div class="subtitle">${isTesting ? "FOR TESTING" : "CASH BILL"}</div>
      </div>
    </div>

    <div class="rule-single"></div>

    <div class="date-row">DATE: ${formattedDate}</div>
    <div class="bill-row">
      <span class="bill-no">Bill No : &nbsp;<strong>${billNo}</strong></span>
      <span class="time-val">${formattedTime}</span>
    </div>

    <div class="rule-double"></div>

    <div class="cust-row">
      <span class="cust-label">Customer :</span>
      <span class="cust-name">${customerName}</span>
    </div>
    <div class="phone-row">
      <span>Phone :</span>
      <strong>${customerPhone}</strong>
    </div>

    <div class="rule-single"></div>

    <div class="grid-two">
      <span>Tot. Weight : <strong>${weightStr}</strong></span>
      <span>Tot.Pcs : <strong>${pcsStr}</strong></span>
    </div>
    <div class="grid-two">
      <span><strong>No of Cards :</strong> &nbsp;${cardsVal}</span>
      <span>Logo : ${logosStr}</span>
    </div>
    <div class="grid-two">
      <span>Box No : <strong>${boxStr}</strong></span>
      <span>Seal :- <strong>${sealStr}</strong></span>
    </div>
    ${
      logoLabelStr || isTesting
        ? `<div class="grid-two">
             <span>${logoLabelStr ? `Logo Label : <strong>${logoLabelStr}</strong>` : ""}</span>
             <span>${isTesting ? "<strong>Testing : YES</strong>" : ""}</span>
           </div>`
        : ""
    }

    <div class="rule-double"></div>
  `;

  const customerSlip = `
    <div class="slip">
      ${sharedTop}
      <div class="customer-footer">
        <span class="pay-badge">${paymentType}</span>
        ${deliveredTag}
      </div>
    </div>
  `;

  const officeSlip = `
    <div class="slip">
      ${sharedTop}
      <div class="office-summary">
        <div class="office-pay">
          <div class="pay-badge">${paymentType}</div>
          ${deliveredTag}
        </div>
        <div class="office-totals">
          <div class="amt-row"><span>Gross Amount :</span><strong>${grossStr}</strong></div>
          <div class="amt-row"><span>Discount :</span><span>${discStr}</span></div>
          <div class="amt-divider"></div>
          <div class="amt-row net"><span>Net Amount :</span><strong>${netStr}</strong></div>
        </div>
      </div>

      <div class="rule-single" style="margin-top: 6px;"></div>

      ${inWords ? `<div class="words-row">In Words: ${inWords}</div>` : ""}
      <div class="note-row"><strong>Note :-</strong> ${narration}</div>

      <div class="sign-row">
        <span>R&amp;D</span>
        <span>XRF</span>
        <span>Laser</span>
      </div>
    </div>
  `;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Cash Bill ${billNo}</title>
<style>
  @page {
    size: 80mm auto;
    margin: 3mm 4mm;
  }
  * {
    box-sizing: border-box;
    font-family: Arial, Helvetica, sans-serif;
    color: #111;
  }
  body {
    margin: 0;
    padding: 0;
    width: 72mm;
    background: #fff;
  }
  .slip {
    padding: 4px 2px 6px;
  }
  .cut-gap {
    margin: 12px 0;
    border-top: 1px dashed #999;
    page-break-before: always;
  }
  .header-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }
  .logo-wrap {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .logo {
    max-width: 44px;
    max-height: 44px;
    object-fit: contain;
  }
  .logo-fallback {
    width: 38px;
    height: 38px;
    border: 1.5px solid #222;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    font-weight: 700;
  }
  .title-wrap {
    flex: 1;
    text-align: center;
  }
  .company {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.2;
  }
  .phone {
    font-size: 11px;
    margin-top: 1px;
  }
  .subtitle {
    display: inline-block;
    font-size: 11.5px;
    font-weight: 700;
    text-decoration: underline;
    margin-top: 2px;
  }
  .rule-single {
    border-top: 1px solid #333;
    margin: 4px 0;
  }
  .rule-double {
    border-top: 3px double #222;
    margin: 4px 0;
  }
  .date-row {
    text-align: right;
    font-size: 11px;
    margin-bottom: 2px;
  }
  .bill-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    font-size: 13px;
    margin: 2px 0 4px;
  }
  .bill-no strong {
    font-size: 15px;
  }
  .time-val {
    font-size: 11px;
  }
  .cust-row {
    display: flex;
    gap: 6px;
    font-size: 11.5px;
    line-height: 1.4;
  }
  .cust-name {
    font-weight: 700;
  }
  .phone-row {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    margin-top: 1px;
  }
  .grid-two {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: 11.5px;
    line-height: 1.5;
  }
  .customer-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 2px 4px;
  }
  .pay-badge {
    font-size: 15px;
    font-weight: 700;
  }
  .delivered-pill {
    border: 1px solid #222;
    padding: 1px 6px;
    font-size: 10.5px;
    font-weight: 700;
  }
  .office-summary {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    padding-top: 4px;
  }
  .office-pay {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .office-totals {
    flex: 1;
    font-size: 11.5px;
  }
  .amt-row {
    display: flex;
    justify-content: space-between;
    line-height: 1.45;
  }
  .amt-divider {
    border-top: 1px solid #444;
    margin: 2px 0;
  }
  .amt-row.net {
    font-size: 13px;
  }
  .words-row {
    font-size: 10.5px;
    line-height: 1.35;
    margin-top: 4px;
  }
  .note-row {
    font-size: 11.5px;
    margin-top: 4px;
  }
  .sign-row {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    font-weight: 700;
    margin-top: 16px;
    padding: 0 4px;
  }
</style>
</head>
<body>
${customerSlip}
<div class="cut-gap"></div>
${officeSlip}
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const docRef = iframe.contentWindow?.document;
  if (!docRef || !iframe.contentWindow) {
    iframe.remove();
    return;
  }

  docRef.open();
  docRef.write(html);
  docRef.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        iframe.remove();
      }, 1500);
    }
  };

  setTimeout(triggerPrint, 250);
}

export interface CashBookPrintSummary {
  date: string;
  opCash: number;
  cash: number;
  huidCash: number;
  cashWithdraw: number;
  cashDeposit: number;
  expenses: number;
  totalCash: number;
  opUpi: number;
  upiJama: number;
  upiKarchu: number;
  totalUpi: number;
  bankOp: number;
  bankJama: number;
  bankKarchu: number;
  closingBalance: number;
  jewelleryDebits: Array<{ name: string; debit: number }>;
  jewelleryDebitTotal: number;
}

function renderCashBookSlipToEscPosRaster(
  summary: CashBookPrintSummary
): number[] {
  if (typeof document === "undefined") return [];

  const CANVAS_WIDTH = 576; // 72 bytes * 8 = standard 80mm thermal printable head width
  const BORDER_X = 2;
  const BOX_WIDTH = CANVAS_WIDTH - BORDER_X * 2; // 572px
  const RIGHT_X = BORDER_X + BOX_WIDTH; // 574px
  const SPLIT_X = 248;

  const formattedDate = formatTokenDateDisplay(summary.date);
  const fmt = (n: number) => n.toFixed(2);

  type SlipRow = {
    label: string;
    value: string;
    bold?: boolean;
    sectionBold?: boolean;
    centerValue?: boolean;
    doubleBottom?: boolean;
  };

  const slipRows: SlipRow[] = [
    { label: "Date", value: formattedDate, centerValue: true, bold: true },
    { label: "Op. Cash", value: fmt(summary.opCash) },
    { label: "Cash", value: fmt(summary.cash) },
    { label: "Huid Cash", value: fmt(summary.huidCash) },
    { label: "Cash Withdr", value: fmt(summary.cashWithdraw) },
    { label: "Cash Deposit", value: fmt(summary.cashDeposit) },
    { label: "Expences", value: fmt(summary.expenses) },
    {
      label: "Total Cash",
      value: fmt(summary.totalCash),
      bold: true,
      doubleBottom: true,
    },
    { label: "Op. UPI", value: fmt(summary.opUpi), sectionBold: true },
    { label: "UPI Jama", value: fmt(summary.upiJama) },
    { label: "UPI Karchu", value: fmt(summary.upiKarchu) },
    {
      label: "Total UPI",
      value: fmt(summary.totalUpi),
      bold: true,
      doubleBottom: true,
    },
    { label: "Bank OP", value: fmt(summary.bankOp), sectionBold: true },
    { label: "Bank Jama", value: fmt(summary.bankJama) },
    { label: "Bank Karchu", value: fmt(summary.bankKarchu) },
    {
      label: "Closing Bal",
      value: fmt(summary.closingBalance),
      bold: true,
      doubleBottom: true,
    },
  ];

  const REGULAR_FONT = "400 27px Arial, Helvetica, sans-serif";
  const SECTION_BOLD_FONT = "500 27px Arial, Helvetica, sans-serif";
  const BOLD_FONT = "600 28px Arial, Helvetica, sans-serif";

  const ROW_H = 44;
  const DOUBLE_RULE_EXTRA = 6;
  const TOP_Y = 2;

  let summaryHeight = 0;
  for (const r of slipRows) {
    summaryHeight += ROW_H + (r.doubleBottom ? DOUBLE_RULE_EXTRA : 0);
  }

  const totalHeight = TOP_Y + summaryHeight + 4;

  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_WIDTH;
  canvas.height = totalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];

  // Solid white paper background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, CANVAS_WIDTH, totalHeight);

  ctx.fillStyle = "#000000";
  ctx.textBaseline = "middle";

  // Top outer border (2px)
  const boxBottomY = TOP_Y + summaryHeight;
  ctx.fillRect(BORDER_X, TOP_Y, BOX_WIDTH, 2);

  // Summary section rows
  let y = TOP_Y;
  for (let idx = 0; idx < slipRows.length; idx += 1) {
    const row = slipRows[idx];
    const midY = y + ROW_H / 2 + 1;
    ctx.font = row.bold
      ? BOLD_FONT
      : row.sectionBold
        ? SECTION_BOLD_FONT
        : REGULAR_FONT;

    ctx.textAlign = "left";
    ctx.fillText(row.label, BORDER_X + 12, midY);

    if (row.centerValue) {
      ctx.textAlign = "center";
      ctx.fillText(row.value, SPLIT_X + (RIGHT_X - SPLIT_X) / 2, midY);
    } else {
      ctx.textAlign = "right";
      ctx.fillText(row.value, RIGHT_X - 12, midY);
    }

    y += ROW_H;
    const isLast = idx === slipRows.length - 1;
    if (row.doubleBottom && !isLast) {
      ctx.fillRect(BORDER_X, y - 1, BOX_WIDTH, 2);
      ctx.fillRect(BORDER_X, y + 3, BOX_WIDTH, 2);
      y += DOUBLE_RULE_EXTRA;
    } else if (isLast && row.doubleBottom) {
      y += DOUBLE_RULE_EXTRA;
    } else {
      ctx.fillRect(BORDER_X, y - 1, BOX_WIDTH, 2);
    }
  }

  // Vertical column divider + Left, Right, Bottom outer borders (2px)
  ctx.fillRect(SPLIT_X, TOP_Y, 2, boxBottomY - TOP_Y);
  ctx.fillRect(BORDER_X, TOP_Y, 2, boxBottomY - TOP_Y);
  ctx.fillRect(RIGHT_X - 2, TOP_Y, 2, boxBottomY - TOP_Y);
  ctx.fillRect(BORDER_X, boxBottomY - 2, BOX_WIDTH, 2);

  // Encode raster strips via GS v 0 (chunks of max 180px height for buffer safety)
  const imageData = ctx.getImageData(0, 0, CANVAS_WIDTH, totalHeight).data;
  const widthBytes = CANVAS_WIDTH / 8; // 72
  const STRIP_H = 180;
  const bytes: number[] = [0x1b, 0x40, 0x1b, 0x61, 0x01]; // Init + Center

  for (let startY = 0; startY < totalHeight; startY += STRIP_H) {
    const stripHeight = Math.min(STRIP_H, totalHeight - startY);
    bytes.push(
      0x1d,
      0x76,
      0x30,
      0x00,
      widthBytes & 0xff,
      (widthBytes >> 8) & 0xff,
      stripHeight & 0xff,
      (stripHeight >> 8) & 0xff
    );

    for (let row = 0; row < stripHeight; row += 1) {
      const py = startY + row;
      for (let bx = 0; bx < widthBytes; bx += 1) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit += 1) {
          const px = bx * 8 + bit;
          const idx = (py * CANVAS_WIDTH + px) * 4;
          const lum =
            0.299 * imageData[idx] +
            0.587 * imageData[idx + 1] +
            0.114 * imageData[idx + 2];
          if (lum < 128) {
            byteVal |= 1 << (7 - bit);
          }
        }
        bytes.push(byteVal);
      }
    }
  }

  bytes.push(0x1b, 0x64, 0x05); // Feed 5 lines
  bytes.push(0x1d, 0x56, 0x42, 0x00); // Partial cut
  return bytes;
}

export function buildCashBookEscPosPayload(
  summary: CashBookPrintSummary
): Uint8Array {
  const rasterBytes = renderCashBookSlipToEscPosRaster(summary);
  if (rasterBytes.length > 0) {
    return new Uint8Array(rasterBytes);
  }

  // Non-DOM fallback (48 chars = full 80mm Font A width)
  const LINE_WIDTH = 48;
  const singleRule = `${"-".repeat(LINE_WIDTH)}\n`;
  const doubleRule = `${"=".repeat(LINE_WIDTH)}\n`;
  const formattedDate = formatTokenDateDisplay(summary.date);

  const bytes: number[] = [];
  const pushText = (txt: string) => bytes.push(...encodeAscii(txt));
  const pushCmd = (...cmd: number[]) => bytes.push(...cmd);
  const pushRow = (label: string, val: number, bold = false) => {
    if (bold) pushCmd(0x1b, 0x45, 0x01);
    pushText(padTwoCols(label, val.toFixed(2), LINE_WIDTH) + "\n");
    if (bold) pushCmd(0x1b, 0x45, 0x00);
  };

  pushCmd(0x1b, 0x40); // Init
  pushCmd(0x1b, 0x61, 0x00); // Left align

  pushText(singleRule);
  pushCmd(0x1b, 0x45, 0x01);
  pushText(padTwoCols("Date", formattedDate, LINE_WIDTH) + "\n");
  pushCmd(0x1b, 0x45, 0x00);
  pushText(singleRule);

  // Cash Section
  pushRow("Op. Cash", summary.opCash);
  pushRow("Cash", summary.cash);
  pushRow("Huid Cash", summary.huidCash);
  pushRow("Cash Withdr", summary.cashWithdraw);
  pushRow("Cash Deposit", summary.cashDeposit);
  pushRow("Expences", summary.expenses);
  pushText(singleRule);
  pushRow("Total Cash", summary.totalCash, true);
  pushText(doubleRule);

  // UPI Section
  pushRow("Op. UPI", summary.opUpi, true);
  pushRow("UPI Jama", summary.upiJama);
  pushRow("UPI Karchu", summary.upiKarchu);
  pushText(singleRule);
  pushRow("Total UPI", summary.totalUpi, true);
  pushText(doubleRule);

  // Bank Section
  pushRow("Bank OP", summary.bankOp, true);
  pushRow("Bank Jama", summary.bankJama);
  pushRow("Bank Karchu", summary.bankKarchu);
  pushText(singleRule);
  pushRow("Closing Bal", summary.closingBalance, true);
  pushText(doubleRule);

  pushCmd(0x1b, 0x64, 0x04); // Feed 4 lines
  pushCmd(0x1d, 0x56, 0x42, 0x00); // Partial cut

  return new Uint8Array(bytes);
}

export function openBrowserCashBookThermalPrint(
  summary: CashBookPrintSummary
): void {
  if (typeof document === "undefined") return;

  const formattedDate = escapeHtml(formatTokenDateDisplay(summary.date));
  const fmt = (n: number) => n.toFixed(2);

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Cash Book Print - ${formattedDate}</title>
<style>
  @page {
    size: 80mm auto;
    margin: 2mm;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    width: 100%;
    margin: 0;
    padding: 1px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    color: #000;
    background: #fff;
    font-size: 14px;
  }
  .receipt-frame {
    width: 100%;
    border: 1.5px solid #000;
    background: #fff;
  }
  table.slip {
    width: 100%;
    border-collapse: collapse;
  }
  table.slip td, table.slip th {
    padding: 4px 7px;
    border-bottom: 1px solid #222;
    font-weight: 400;
    line-height: 1.35;
  }
  table.slip td.lbl {
    width: 42%;
    border-right: 1px solid #222;
    text-align: left;
    white-space: nowrap;
  }
  table.slip td.val {
    width: 58%;
    text-align: right;
    font-variant-numeric: tabular-nums;
    font-weight: 400;
  }
  table.slip tr.date-row td.val {
    text-align: center;
    font-weight: 500;
  }
  table.slip tr.summary-row td {
    font-weight: 600;
    font-size: 15px;
    border-bottom: 3px double #000;
  }
  table.slip tr.summary-row.last-row td {
    border-bottom: none;
  }
  table.slip tr.section-bold td {
    font-weight: 500;
  }
</style>
</head>
<body>
  <div class="receipt-frame">
  <table class="slip">
    <tr class="date-row">
      <td class="lbl">Date</td>
      <td class="val">${formattedDate}</td>
    </tr>
    <tr>
      <td class="lbl">Op. Cash</td>
      <td class="val">${fmt(summary.opCash)}</td>
    </tr>
    <tr>
      <td class="lbl">Cash</td>
      <td class="val">${fmt(summary.cash)}</td>
    </tr>
    <tr>
      <td class="lbl">Huid Cash</td>
      <td class="val">${fmt(summary.huidCash)}</td>
    </tr>
    <tr>
      <td class="lbl">Cash Withdr</td>
      <td class="val">${fmt(summary.cashWithdraw)}</td>
    </tr>
    <tr>
      <td class="lbl">Cash Deposit</td>
      <td class="val">${fmt(summary.cashDeposit)}</td>
    </tr>
    <tr>
      <td class="lbl">Expences</td>
      <td class="val">${fmt(summary.expenses)}</td>
    </tr>
    <tr class="summary-row">
      <td class="lbl">Total Cash</td>
      <td class="val">${fmt(summary.totalCash)}</td>
    </tr>
    <tr class="section-bold">
      <td class="lbl">Op. UPI</td>
      <td class="val">${fmt(summary.opUpi)}</td>
    </tr>
    <tr>
      <td class="lbl">UPI Jama</td>
      <td class="val">${fmt(summary.upiJama)}</td>
    </tr>
    <tr>
      <td class="lbl">UPI Karchu</td>
      <td class="val">${fmt(summary.upiKarchu)}</td>
    </tr>
    <tr class="summary-row">
      <td class="lbl">Total UPI</td>
      <td class="val">${fmt(summary.totalUpi)}</td>
    </tr>
    <tr class="section-bold">
      <td class="lbl">Bank OP</td>
      <td class="val">${fmt(summary.bankOp)}</td>
    </tr>
    <tr>
      <td class="lbl">Bank Jama</td>
      <td class="val">${fmt(summary.bankJama)}</td>
    </tr>
    <tr>
      <td class="lbl">Bank Karchu</td>
      <td class="val">${fmt(summary.bankKarchu)}</td>
    </tr>
    <tr class="summary-row last-row">
      <td class="lbl">Closing Bal</td>
      <td class="val">${fmt(summary.closingBalance)}</td>
    </tr>
  </table>
  </div>
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const docRef = iframe.contentWindow?.document;
  if (!docRef || !iframe.contentWindow) {
    iframe.remove();
    return;
  }

  docRef.open();
  docRef.write(html);
  docRef.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        iframe.remove();
      }, 1500);
    }
  };

  setTimeout(triggerPrint, 250);
}
