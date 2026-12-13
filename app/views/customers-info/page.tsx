import type { Metadata } from "next";
import { CustomersInfoModule } from "@/components/CustomersInfoModule";

export const metadata: Metadata = {
  title: "Customers Info",
};

export default function CustomersInfoPage() {
  return <CustomersInfoModule />;
}
