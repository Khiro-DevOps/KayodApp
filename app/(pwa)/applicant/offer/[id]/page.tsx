import type { Metadata } from "next";
import OfferPageClient from "@/components/job-offer/OfferPageClient";

export const metadata: Metadata = {
  title: "Job Offer",
};
import { loadApplicantOffer } from "./_lib/load-applicant-offer";

export default async function ApplicantOfferOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const offer = await loadApplicantOffer(id, { includeSigningData: true });

  return (
    <OfferPageClient
      mode="overview"
      token={offer.offerToken}
      applicationId={offer.applicationId}
      offer={{ status: offer.offerStatus }}
      isAlreadySigned={offer.isAlreadySigned}
      applicationStatus={offer.applicationStatus}
      companyName={offer.companyName}
      candidateFirstName={offer.candidateFirstName}
      candidateFullName={offer.candidateFullName}
      candidateEmail={offer.candidateEmail}
      jobTitle={offer.jobTitle}
      location={offer.location}
      branchName={offer.branchName}
      branchAddress={offer.branchAddress}
      employmentType={offer.employmentType}
      probationDays={offer.probationDays}
      workSetup={offer.workSetup}
      department={offer.department}
      startDate={offer.startDate}
      expiresAt={offer.expiresAt}
      salaryMin={offer.salaryMin}
      salaryMax={offer.salaryMax}
      jobSalaryMax={offer.jobSalaryMax ?? null}
      currency={offer.currency}
      hrEmail={offer.hrEmail}
      hrSignerName={offer.hrSignerName}
      hrSignedAt={offer.hrSignedAt}
      candidateSignedAt={offer.candidateSignedAt}
      candidateSignerIp={offer.candidateSignerIp}
      contractSha256={offer.contractSha256}
      signedContractSha256={offer.signedContractSha256}
      signedPdfUrl={offer.signedPdfUrl}
      negotiations={offer.negotiations}
      isHR={offer.isHR}
      scheduleType={offer.scheduleType}
      workDaysPerWeek={offer.workDaysPerWeek}
      restDaysPolicy={offer.restDaysPolicy}
      shiftRotationPattern={offer.shiftRotationPattern}
      shiftStart={offer.shiftStart}
      shiftEnd={offer.shiftEnd}
      workDays={offer.workDays}
      workScheduleSummary={offer.workScheduleSummary}
      reportsTo={offer.reportsTo}
      leaveCreditsSummary={offer.leaveCreditsSummary}
      hmoCoverageSummary={offer.hmoCoverageSummary}
      allowances={offer.allowances}
      monthlyAllowanceTotal={offer.monthlyAllowanceTotal}
      attendanceIncentive={offer.attendanceIncentive}
      performanceBonus={offer.performanceBonus}
      companyPolicies={offer.companyPolicies}
      rolePolicies={offer.rolePolicies}
      offerNotes={offer.offerNotes}
    />
  );
}

