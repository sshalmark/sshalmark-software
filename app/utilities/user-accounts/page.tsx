import type { Metadata } from "next";
import { UserAccountsModule } from "@/components/UserAccountsModule";

export const metadata: Metadata = {
  title: "User Accounts",
};

export default function UserAccountsPage() {
  return <UserAccountsModule />;
}
