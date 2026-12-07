import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Attendance",
};

export default function EmployeeAttendanceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
