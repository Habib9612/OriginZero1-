import { DeveloperPortal } from '@/src/components/DeveloperPortal';
import { SectionHeading } from '@/src/components/shared/section-heading';

export function PortalSection() {
  return (
    <section id="portal" className="scroll-mt-20 border-t border-[#EAEAEA] bg-[#FFFFFF] py-20 sm:py-28">
      <div className="container-page">
        <SectionHeading
          align="left"
          eyebrow="Developer Console"
          title="Test live retrieval and inspect audit logs."
          description="Generate tenant API keys, test URLs across routing policies, inspect SQLite and Firestore history, and benchmark execution layers."
        />
        <div className="mt-10">
          <DeveloperPortal />
        </div>
      </div>
    </section>
  );
}
