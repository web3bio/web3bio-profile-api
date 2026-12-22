"use client";

import DashboardClient from "./DashboardClient";
import Web3Provider from "./Web3Provider";

export default function DashboardShell() {
  return (
    <Web3Provider>
      <DashboardClient />
    </Web3Provider>
  );
}
