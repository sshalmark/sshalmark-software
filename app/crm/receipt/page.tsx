import type { Metadata } from "next";
import { ReceiptModule } from "@/components/ReceiptModule";

export const metadata: Metadata = {
  title: "Receipt",
};

export default function ReceiptPage() {
  return <ReceiptModule />;
}
