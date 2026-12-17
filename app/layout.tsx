import type { Metadata, Viewport } from "next";
import { Sora } from "next/font/google";
import { AuthProvider } from "@/components/AuthProvider";
import { DevToolsGuard } from "@/components/DevToolsGuard";
import { AppHeader } from "@/components/AppHeader";
// import { AppSidebar } from "@/components/AppSidebar";
import { ToastProvider } from "@/components/ToastProvider";
import { PrinterProvider } from "@/components/PrinterProvider";
import { PwaProvider } from "@/components/PwaProvider";
import { GlobalInputGuards } from "@/components/GlobalInputGuards";
import "./globals.css";

const sora = Sora({
  variable: "--font-sora",
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  display: "swap",
});

export const viewport: Viewport = {
  themeColor: "#9f3307",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: {
    default: "SS Halmark",
    template: "%s | SS Halmark",
  },
  description: "SS Halmark — Hallmarking, Billing, CRM & Accounting Suite",
  applicationName: "SS Halmark",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "SS Halmark",
  },
  icons: {
    icon: [
      { url: "/api/pwa-icon?size=32", sizes: "32x32", type: "image/png" },
      { url: "/api/pwa-icon?size=192", sizes: "192x192", type: "image/png" },
      { url: "/api/pwa-icon?size=512", sizes: "512x512", type: "image/png" },
    ],
    shortcut: [{ url: "/api/pwa-icon?size=192", type: "image/png" }],
    apple: [
      { url: "/api/pwa-icon?size=152", sizes: "152x152", type: "image/png" },
      { url: "/api/pwa-icon?size=167", sizes: "167x167", type: "image/png" },
      { url: "/api/pwa-icon?size=180", sizes: "180x180", type: "image/png" },
    ],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sora.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#fafafa] font-sans text-[#171717]">
        <ToastProvider>
          <DevToolsGuard />
          <PwaProvider>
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
          </PwaProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
