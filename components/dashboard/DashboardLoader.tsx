"use client";

import dynamic from "next/dynamic";

const DashboardShell = dynamic(() => import("./DashboardShell"), {
  ssr: false,
  loading: () => (
    <div className="dash-root">
      <header className="dash-topbar">
        <div className="dash-topbar-inner">
          <div className="dash-skeleton-pill" />
          <div className="dash-skeleton-pill" />
        </div>
      </header>
      <main className="dash-main">
        <div className="dash-skeleton-header" />
        <div className="dash-skeleton-grid">
          <div className="dash-skeleton-card" />
          <div className="dash-skeleton-card" />
          <div className="dash-skeleton-card" />
        </div>
      </main>
    </div>
  ),
});

export default function DashboardLoader() {
  return <DashboardShell />;
}
