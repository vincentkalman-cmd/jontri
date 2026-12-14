import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://jontri.com"),
  title: "Jontri | AI Voice Agents, Lead Generation & Automation",
  description:
    "Jontri sets up and manages AI voice agents, lead prospecting, website chatbots, review management, and SEO—so businesses capture every lead and cut busywork.",
  keywords: [
    "AI voice agent",
    "lead generation",
    "business automation",
    "AI chatbot",
    "review management",
    "SEO automation",
  ],
  applicationName: "Jontri",
  alternates: {
    canonical: "https://jontri.com",
  },
  openGraph: {
    title: "Jontri | AI Voice Agents, Lead Generation & Automation",
    description:
      "Done-for-you AI automation: 24/7 AI call answering, automated lead generation, chatbots, and SEO that gets you found on Google and in AI answers.",
    url: "https://jontri.com",
    siteName: "Jontri",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Jontri | AI Voice Agents, Lead Generation & Automation",
    description:
      "Done-for-you AI automation: 24/7 AI call answering, automated lead generation, chatbots, and SEO that gets you found on Google and in AI answers.",
  },
  robots: { index: true, follow: true },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://jontri.com/#organization",
      name: "Jontri",
      url: "https://jontri.com",
      logo: "https://jontri.com/icon.svg",
      email: "hello@jontri.com",
    },
    {
      "@type": "WebSite",
      "@id": "https://jontri.com/#website",
      url: "https://jontri.com",
      name: "Jontri",
      publisher: { "@id": "https://jontri.com/#organization" },
    },
    {
      "@type": "ProfessionalService",
      "@id": "https://jontri.com/#service",
      name: "Jontri",
      url: "https://jontri.com",
      description:
        "Done-for-you AI automation for businesses: AI voice receptionists, lead prospecting, website chatbots, review management, SEO and AI search visibility, and follow-up automation.",
      provider: { "@id": "https://jontri.com/#organization" },
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
