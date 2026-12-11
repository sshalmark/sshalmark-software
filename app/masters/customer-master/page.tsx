import type { Metadata } from "next";
import { CustomerMasterModule } from "@/components/CustomerMasterModule";

export const metadata: Metadata = {
  title: "Customer Master",
};

export default function CustomerMasterPage() {
  return <CustomerMasterModule />;
}
