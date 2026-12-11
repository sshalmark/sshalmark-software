import type { Metadata } from "next";
import { TestCertificateBillRegisterModule } from "@/components/TestCertificateBillRegisterModule";

export const metadata: Metadata = {
  title: "Test Certificate Bill Reg.",
};

export default function TestCertificateBillRegPage() {
  return <TestCertificateBillRegisterModule />;
}
