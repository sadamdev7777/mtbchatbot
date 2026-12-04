import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "MTB Inbox", template: "%s · MTB Inbox" },
  description: "WhatsApp customer platform for Muslimtravelbug",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "MTB Inbox", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/icon-192.png" },
};

// Fixed to the screen like an app: no pinch zoom and no zoom-on-focus (inputs are 16px on phones, see globals.css).
// viewportFit lets the layout reach under the iPhone home bar, where safe-area padding keeps buttons clear.
export const viewport: Viewport = { themeColor: "#0B2B26", width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
