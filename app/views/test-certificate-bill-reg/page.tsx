import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Test Certificate Bill Reg.",
};

export default function TestCertificateBillRegPage() {
  return <ComingSoonPage path="/views/test-certificate-bill-reg" />;
}
