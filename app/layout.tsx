import type { Metadata } from "next";
import { Sora } from "next/font/google";
import { AuthProvider } from "@/components/AuthProvider";
import { DevToolsGuard } from "@/components/DevToolsGuard";
import { AppHeader } from "@/components/AppHeader";
// import { AppSidebar } from "@/components/AppSidebar";
import { ToastProvider } from "@/components/ToastProvider";
import { PrinterProvider } from "@/components/PrinterProvider";
import { GlobalInputGuards } from "@/components/GlobalInputGuards";
import "./globals.css";

const sora = Sora({
  variable: "--font-sora",
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "SS Halmark",
    template: "%s | SS Halmark",
  },
  description: "SS Halmark — Hallmarking, Billing, CRM & Accounting Suite",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sora.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#fafafa] font-sans text-[#171717]">
        <ToastProvider>
          <DevToolsGuard />
          <AuthProvider>
            <PrinterProvider>
              <GlobalInputGuards />
              <AppHeader />
              <div className="flex flex-1">
                {/* <AppSidebar /> */}
                <div className="flex min-w-0 flex-1 flex-col">{children}</div>
              </div>
            </PrinterProvider>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
