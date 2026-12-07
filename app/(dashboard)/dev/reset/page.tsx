import type { Metadata } from "next";
import { notFound } from "next/navigation"

export const metadata: Metadata = {
  title: "Dev Reset",
};
import ResetForm from "./reset-form"

export default function DevResetPage() {
  if (process.env.NODE_ENV === "production") {
    notFound()
  }
  return <ResetForm />
}
