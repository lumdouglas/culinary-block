import { PermitWizard } from "@/components/catering-permit/permit-wizard";
import { loadPermitSession } from "@/app/actions/permit";

export const metadata = {
  title: "Catering Permit Assistant | Culinary Block",
  description:
    "Fill out your Santa Clara County catering permit application with our AI assistant. Supports English, Spanish, Chinese, and Vietnamese.",
};

export default async function CateringPermitPage({
  searchParams,
}: {
  searchParams: Promise<{ resume?: string | string[] }>;
}) {
  const { resume } = await searchParams;
  const resumeId = typeof resume === "string" ? resume : undefined;
  const resumed = resumeId ? await loadPermitSession(resumeId) : null;

  return (
    <div className="min-h-screen bg-slate-50">
      <PermitWizard
        initialResume={resumed}
        resumeNotFound={Boolean(resumeId) && !resumed}
      />
    </div>
  );
}
