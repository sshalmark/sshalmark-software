import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

export interface BusinessInfoSettings {
  companyName: string;
  tagline: string;
  address: string;
  place: string;
  state: string;
  phone: string;
  email: string;
  bisRecognitionNo: string;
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

export const DEFAULT_INFO_SETTINGS: BusinessInfoSettings = {
  companyName: "SS Halmark",
  tagline: "BIS Recognised Assaying & Hallmarking Centre",
  address: "",
  place: "",
  state: "",
  phone: "",
  email: "",
  bisRecognitionNo: "",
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

function toNum(raw: unknown, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export async function fetchBusinessSettings(): Promise<AllBusinessSettings> {
  const [infoSnap, gstSnap, bankSnap] = await Promise.all([
    getDoc(doc(db, "settings", "info")),
    getDoc(doc(db, "settings", "gst")),
    getDoc(doc(db, "settings", "bank")),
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
      phone: typeof infoData.phone === "string" ? infoData.phone : "",
      email: typeof infoData.email === "string" ? infoData.email : "",
      bisRecognitionNo:
        typeof infoData.bisRecognitionNo === "string"
          ? infoData.bisRecognitionNo
          : "",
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
