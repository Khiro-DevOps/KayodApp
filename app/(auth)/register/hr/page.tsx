import type { Metadata } from "next";
import HrRegisterFormClient from "./hr-register-form-client";

export const metadata: Metadata = {
  title: "HR Sign Up",
};
import { validateHrInviteToken } from "./actions";

export const dynamic = "force-dynamic";

export default async function HrRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; mode?: string }>;
}) {
  const resolvedParams = await searchParams;
  const inviteToken =
    typeof resolvedParams?.invite === "string" ? resolvedParams.invite.trim() : null;
  const rawMode = typeof resolvedParams?.mode === "string" ? resolvedParams.mode.trim() : null;
  const inviteValidation = inviteToken ? await validateHrInviteToken(inviteToken) : null;

  const initialMode = rawMode === "invite" ? "invite" : "create";

  return (
    <div className="fixed inset-0 flex h-screen w-full items-center justify-center overflow-hidden bg-[#F5F6FB] p-6">
      <HrRegisterFormClient
        inviteToken={inviteToken}
        inviteValidation={inviteValidation}
        initialMode={initialMode}
      />
    </div>
  );
}
