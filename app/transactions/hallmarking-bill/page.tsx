import type { Metadata } from "next";
import { HallmarkingBillModule } from "@/components/HallmarkingBillModule";

export const metadata: Metadata = {
  title: "Hallmarking Bill",
};

export default function HallmarkingBillPage() {
  return <HallmarkingBillModule />;
}
