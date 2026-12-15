import type { Metadata } from "next";
import { LoginModule } from "@/components/LoginModule";

export const metadata: Metadata = {
  title: "Login",
};

export default function LoginPage() {
  return <LoginModule />;
}
