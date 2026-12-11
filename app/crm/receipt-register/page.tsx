import type { Metadata } from "next";
import { ReceiptRegisterModule } from "@/components/ReceiptRegisterModule";

export const metadata: Metadata = {
  title: "Receipt Register",
};

export default function ReceiptRegisterPage() {
  return <ReceiptRegisterModule />;
}
