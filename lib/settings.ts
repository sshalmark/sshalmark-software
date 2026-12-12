import { doc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDoc } from "@/lib/firestoreServer";

export interface BusinessInfoSettings {
  companyName: string;
  tagline: string;
  address: string;
  place: string;
  state: string;
  stateCode: string;
  phone: string;
  email: string;
  bisRecognitionNo: string;
  logoUrl: string;
}

export interface GstSettings {
  gstNumber: string;
  cgstPercent: number;
  sgstPercent: number;
  igstPercent: number;
}

export interface BankDetailsSettings {
  companyName: string;
  place: string;
  bankName: string;
  branch: string;
  bankAccount: string;
  ifscCode: string;
  upiNo: string;
}

export interface AllBusinessSettings {
  info: BusinessInfoSettings;
  gst: GstSettings;
  bank: BankDetailsSettings;
  hasSavedGst: boolean;
}

export interface HallmarkBillModuleSettings {
  rate: number;
  c2Rate: number;
}

export interface AllModuleSettings {
  hallmarkBill: HallmarkBillModuleSettings;
  hasSavedHallmarkBill: boolean;
}

export const DEFAULT_INFO_SETTINGS: BusinessInfoSettings = {
  companyName: "SS Halmark",
  tagline: "BIS Recognised Assaying & Hallmarking Centre",
  address: "",
  place: "",
  state: "",
  stateCode: "",
  phone: "",
  email: "",
  bisRecognitionNo: "",
  logoUrl: "",
};

export const DEFAULT_GST_SETTINGS: GstSettings = {
  gstNumber: "",
  cgstPercent: 9,
  sgstPercent: 9,
  igstPercent: 18,
};

export const DEFAULT_BANK_SETTINGS: BankDetailsSettings = {
  companyName: "SS Halmark",
  place: "",
  bankName: "",
  branch: "",
  bankAccount: "",
  ifscCode: "",
  upiNo: "",
};

export const DEFAULT_HALLMARK_BILL_MODULE_SETTINGS: HallmarkBillModuleSettings = {
  rate: 0,
  c2Rate: 0,
};

function toNum(raw: unknown, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export async function fetchBusinessSettings(): Promise<AllBusinessSettings> {
  const [infoSnap, gstSnap, bankSnap] = await Promise.all([
    serverGetDoc(doc(db, "settings", "info"), "settings/info"),
    serverGetDoc(doc(db, "settings", "gst"), "settings/gst"),
    serverGetDoc(doc(db, "settings", "bank"), "settings/bank"),
  ]);

  const infoData = infoSnap.exists() ? infoSnap.data() : {};
  const gstData = gstSnap.exists() ? gstSnap.data() : {};
  const bankData = bankSnap.exists() ? bankSnap.data() : {};

  return {
    info: {
      companyName:
        typeof infoData.companyName === "string" && infoData.companyName.trim()
          ? infoData.companyName
          : DEFAULT_INFO_SETTINGS.companyName,
      tagline:
        typeof infoData.tagline === "string"
          ? infoData.tagline
          : DEFAULT_INFO_SETTINGS.tagline,
      address: typeof infoData.address === "string" ? infoData.address : "",
      place: typeof infoData.place === "string" ? infoData.place : "",
      state: typeof infoData.state === "string" ? infoData.state : "",
      stateCode:
        typeof infoData.stateCode === "string" ? infoData.stateCode : "",
      phone: typeof infoData.phone === "string" ? infoData.phone : "",
      email: typeof infoData.email === "string" ? infoData.email : "",
      bisRecognitionNo:
        typeof infoData.bisRecognitionNo === "string"
          ? infoData.bisRecognitionNo
          : "",
      logoUrl: typeof infoData.logoUrl === "string" ? infoData.logoUrl : "",
    },
    gst: {
      gstNumber: typeof gstData.gstNumber === "string" ? gstData.gstNumber : "",
      cgstPercent: toNum(gstData.cgstPercent, DEFAULT_GST_SETTINGS.cgstPercent),
      sgstPercent: toNum(gstData.sgstPercent, DEFAULT_GST_SETTINGS.sgstPercent),
      igstPercent: toNum(gstData.igstPercent, DEFAULT_GST_SETTINGS.igstPercent),
    },
    bank: {
      companyName:
        typeof bankData.companyName === "string" && bankData.companyName.trim()
          ? bankData.companyName
          : DEFAULT_BANK_SETTINGS.companyName,
      place: typeof bankData.place === "string" ? bankData.place : "",
      bankName: typeof bankData.bankName === "string" ? bankData.bankName : "",
      branch: typeof bankData.branch === "string" ? bankData.branch : "",
      bankAccount:
        typeof bankData.bankAccount === "string" ? bankData.bankAccount : "",
      ifscCode: typeof bankData.ifscCode === "string" ? bankData.ifscCode : "",
      upiNo: typeof bankData.upiNo === "string" ? bankData.upiNo : "",
    },
    hasSavedGst: gstSnap.exists(),
  };
}

export async function fetchModuleSettings(): Promise<AllModuleSettings> {
  const modulesSnap = await serverGetDoc(
    doc(db, "settings", "modules"),
    "settings/modules"
  );
  const data = modulesSnap.exists() ? modulesSnap.data() : {};
  const hbRaw =
    data.hallmarkBill && typeof data.hallmarkBill === "object"
      ? (data.hallmarkBill as Record<string, unknown>)
      : {};

  return {
    hallmarkBill: {
      rate: toNum(hbRaw.rate, DEFAULT_HALLMARK_BILL_MODULE_SETTINGS.rate),
      c2Rate: toNum(hbRaw.c2Rate, DEFAULT_HALLMARK_BILL_MODULE_SETTINGS.c2Rate),
    },
    hasSavedHallmarkBill: Boolean(data.hallmarkBill),
  };
}
