import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Outstanding Customer",
};

export default function OutstandingCustomerPage() {
  return <ComingSoonPage path="/crm/outstanding-customer" />;
}
