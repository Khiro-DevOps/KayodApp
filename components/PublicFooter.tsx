import Link from "next/link";

export default function PublicFooter() {
  return (
    <footer className="mx-auto mt-4 flex w-full max-w-7xl flex-col items-center justify-between gap-3 border-t border-[#1E1B4B]/10 pt-4 text-xs text-[#4E4B73] sm:flex-row">
      <p className="font-medium">
        © 2026 Kayod. All-in-one HRIS, ATS &amp; Payroll built for Philippine teams.
      </p>
      <div className="flex items-center gap-6 font-semibold text-[#1E1B4B]">
        <Link href="/jobs" className="hover:text-[#5B5896]">
          Open Jobs
        </Link>
        <Link href="/login" className="hover:text-[#5B5896]">
          Sign In
        </Link>
        <Link href="/register" className="hover:text-[#5B5896]">
          Register
        </Link>
      </div>
    </footer>
  );
}
