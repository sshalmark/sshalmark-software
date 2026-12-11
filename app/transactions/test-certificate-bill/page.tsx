import type { Metadata } from "next";
import { TestCertificateBillModule } from "@/components/TestCertificateBillModule";

export const metadata: Metadata = {
  title: "Test Certificate Bill",
};

export default function TestCertificateBillPage() {
  return <TestCertificateBillModule />;
}
