import { ArrowRight } from 'lucide-react';
import { DeveloperPortal } from '@/src/components/DeveloperPortal';
import { SectionHeading } from '@/src/components/shared/section-heading';
import { buttonVariants } from '@/src/components/ui/button';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function PortalSection() {
  const { authenticated, navigate } = useCustomerAuth();

  return (
    <section id="portal" className="scroll-mt-20 border-t border-[#EAEAEA] bg-[#FFFFFF] py-20 sm:py-28">
      <div className="container-page">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading
            align="left"
            eyebrow="Developer Console"
            title="Test live retrieval and inspect audit logs."
            description="Generate tenant API keys, test URLs across routing policies, inspect SQLite and Firestore history, and benchmark execution layers."
          />
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <a
              href={authenticated ? '/console' : '/register'}
              onClick={(e) => {
                e.preventDefault();
                navigate(authenticated ? '/console' : '/register');
              }}
              className={cn(buttonVariants({ size: 'default' }))}
            >
              <span>{authenticated ? 'Open SaaS Workspace' : 'Create Customer Account'}</span>
              <ArrowRight className="size-4" />
            </a>
            {!authenticated && (
              <a
                href="/login"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/login');
                }}
                className={cn(buttonVariants({ variant: 'outline', size: 'default' }))}
              >
                Sign In to Console
              </a>
            )}
          </div>
        </div>
        <div className="mt-10">
          <DeveloperPortal />
        </div>
      </div>
    </section>
  );
}
