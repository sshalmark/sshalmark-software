import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "User Accounts",
};

export default function UserAccountsPage() {
  return <ComingSoonPage path="/utilities/user-accounts" />;
}
