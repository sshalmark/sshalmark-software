import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Hallmarking Bill Reg.",
};

export default function HallmarkingBillRegPage() {
  return <ComingSoonPage path="/views/hallmarking-bill-reg" />;
}
