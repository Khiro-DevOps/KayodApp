import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Interview Room",
};

export default function ApplicantInterviewRoomLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <>{children}</>;
}