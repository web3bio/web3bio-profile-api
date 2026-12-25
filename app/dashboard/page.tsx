import type { Metadata } from "next";
import DashboardLoader from "@/components/dashboard/DashboardLoader";

export const metadata: Metadata = {
  title: "API Key Dashboard - Web3.bio Profile API",
  description:
    "Self-serve API key console and Base Sepolia USDC prepaid quota management for Web3.bio Profile API.",
  robots: "noindex, nofollow",
};

export default function DashboardPage() {
  return <DashboardLoader />;
}
