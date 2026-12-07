import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Create Resume",
};

export default function CreateResumePage() {
  redirect("/resume");
}