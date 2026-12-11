import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Customer Opening",
};

export default function CustomerOpeningPage() {
  return <ComingSoonPage path="/masters/customer-opening" />;
}
