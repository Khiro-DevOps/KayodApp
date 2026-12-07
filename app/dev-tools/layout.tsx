import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Developer Tools",
};

export default function DevToolsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
