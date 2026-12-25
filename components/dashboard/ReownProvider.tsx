"use client";

import type { ReactNode } from "react";
import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { base, baseSepolia } from "@reown/appkit/networks";
import { WagmiProvider } from "wagmi";
import { WalletModalContext } from "./Web3Provider";

const projectId = process.env.NEXT_PUBLIC_REOWN_PROJECT_ID!.trim();
const networks: [typeof baseSepolia, typeof base] = [baseSepolia, base];
const adapter = new WagmiAdapter({ projectId, networks });
const origin = window.location.origin;
const appKit = createAppKit({
  adapters: [adapter],
  networks,
  defaultNetwork: baseSepolia,
  projectId,
  metadata: {
    name: "Web3.bio Profile API",
    description: "Self-serve API Key & Prepaid Quota Dashboard",
    url: origin,
    icons: [`${origin}/favicon.svg`],
  },
  features: {
    analytics: false,
    email: false,
    socials: false,
    swaps: false,
    onramp: false,
  },
  themeMode: "light",
  themeVariables: {
    "--w3m-accent": "#121212",
    "--w3m-font-family":
      'Inter, -apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    "--w3m-border-radius-master": "2px",
  },
});
const walletModal = {
  hasReownProjectId: true,
  openWalletModal: () => void appKit.open(),
};

export default function ReownProvider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={adapter.wagmiConfig}>
      <WalletModalContext.Provider value={walletModal}>
        {children}
      </WalletModalContext.Provider>
    </WagmiProvider>
  );
}
