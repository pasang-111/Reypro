import type { Metadata } from "next";
import { ActionFeedback } from "@/components/shared/ActionFeedback";
import "./globals.css";
import { BrandThemeProvider } from "@/context/BrandThemeProvider";
import { AuthGate } from "@/components/AuthGate";

export const metadata: Metadata = {
  title: "ReyPro — Your Home. Your Style. Your Choice.",
  description:
    "ReyPro multi-company construction selection portal: client marketplace, office CRM, colour consistency, variations, invoices, Xero.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <BrandThemeProvider>
          <AuthGate>{children}</AuthGate>
          <ActionFeedback />
        </BrandThemeProvider>
      </body>
    </html>
  );
}
