import { CurrentYear } from '@/src/components/shared/current-year';
import { Logo } from '@/src/components/shared/logo';
import { footerNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

const MACHINE_READABLE_PATHS = new Set([
  '/llms.txt',
  '/llms-full.txt',
  '/openapi.json',
  '/agents.json',
  '/.well-known/mcp.json',
  '/sitemap.xml',
  '/robots.txt',
]);

export function SiteFooter() {
  const { navigate } = useCustomerAuth();

  return (
    <footer className="border-t border-[#101116]/10 bg-[#FAFAFA] text-[#101116]">
      <div className="mx-auto max-w-[1240px] px-4 pt-14 pb-10 sm:px-8 sm:pt-16">
        <div className="grid grid-cols-1 gap-x-8 gap-y-10 pb-12 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-[1.35fr_repeat(5,minmax(0,1fr))] sm:pb-14">
          <div className="flex max-w-[280px] flex-col items-start gap-4">
            <Logo
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
            />
            <p className="text-[14px] leading-[1.6] text-[#56585D]">
              {siteConfig.tagline}
            </p>
          </div>

          {footerNav.map((group) => (
            <div key={group.title} className="min-w-0">
              <h2 className="text-[13px] font-semibold text-[#101116]">
                {group.title}
              </h2>
              <ul className="mt-3.5 flex flex-col gap-1.5">
                {group.items.map((item) => {
                  const isAsset = MACHINE_READABLE_PATHS.has(item.href);
                  const isInternal = item.href.startsWith('/') && !isAsset;
                  return (
                    <li key={item.label}>
                      <a
                        href={item.href}
                        onClick={
                          isInternal
                            ? (e) => {
                                e.preventDefault();
                                navigate(item.href);
                              }
                            : undefined
                        }
                        className="inline-flex py-1 text-[14px] leading-snug text-[#56585D] transition-colors hover:text-[#101116]"
                      >
                        {item.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex flex-col items-start justify-between gap-2.5 border-t border-[#101116]/10 pt-6 text-[13px] text-[#56585D] sm:flex-row sm:items-center">
          <p>© <CurrentYear /> {siteConfig.name}.</p>
          <p className="font-mono text-[12px] leading-relaxed">
            GHOST · LITE · EDGE · Feed-of-Feeds · LIVE
          </p>
        </div>
      </div>
    </footer>
  );
}
