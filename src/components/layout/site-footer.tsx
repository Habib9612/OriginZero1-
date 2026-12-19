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
      <div className="mx-auto max-w-[1240px] px-5 pt-16 pb-10 sm:px-8">
        <div className="grid gap-10 pb-14 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
          <div className="flex max-w-[260px] flex-col items-start gap-4">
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
            <div key={group.title}>
              <h2 className="text-[13px] font-semibold text-[#101116]">
                {group.title}
              </h2>
              <ul className="mt-4 flex flex-col gap-2.5">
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
                        className="text-[14px] text-[#56585D] transition-colors hover:text-[#101116]"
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

        <div className="flex flex-col items-start justify-between gap-2 border-t border-[#101116]/10 pt-6 text-[13px] text-[#56585D] sm:flex-row sm:items-center">
          <p>© <CurrentYear /> {siteConfig.name}.</p>
          <p className="font-mono text-[12px]">GHOST · LITE · EDGE · Feed-of-Feeds · LIVE</p>
        </div>
      </div>
    </footer>
  );
}
