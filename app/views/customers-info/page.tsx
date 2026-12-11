import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Customers Info",
};

export default function CustomersInfoPage() {
  return <ComingSoonPage path="/views/customers-info" />;
}
