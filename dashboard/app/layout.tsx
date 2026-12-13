import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import Header from "./header";

export const metadata: Metadata = {
  title: "ads-pilot dashboard",
  description: "ads-pilot dashboard: campaigns, audit log and kill switch",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Header />
        {children}
      </body>
    </html>
  );
}