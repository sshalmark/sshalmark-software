import type { Metadata } from "next";
import { HallmarkingBillRegisterModule } from "@/components/HallmarkingBillRegisterModule";

export const metadata: Metadata = {
  title: "Hallmarking Bill Reg.",
};

export default function HallmarkingBillRegPage() {
  return <HallmarkingBillRegisterModule />;
}
