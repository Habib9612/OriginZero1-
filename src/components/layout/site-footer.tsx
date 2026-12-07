import { CurrentYear } from '@/src/components/shared/current-year';
import { Logo } from '@/src/components/shared/logo';
import { footerNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';

export function SiteFooter() {
  return (
    <footer className="border-t border-[#EAEAEA] bg-[#FFFFFF]">
      <div className="container-page grid gap-12 py-16 lg:grid-cols-[1.2fr_2fr] lg:gap-16">
        <div className="flex max-w-xs flex-col items-start gap-5">
          <Logo />
          <p className="text-sm leading-relaxed text-[#6B7280]">
            {siteConfig.tagline}
          </p>
        </div>

        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4">
          {footerNav.map((group) => (
            <div key={group.title}>
              <h2 className="text-sm font-semibold text-[#111111]">{group.title}</h2>
              <ul className="mt-4 flex flex-col gap-3">
                {group.items.map((item) => (
                  <li key={item.label}>
                    <a
                      href={item.href}
                      className="text-sm text-[#6B7280] transition-colors hover:text-[#111111]"
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-[#EAEAEA]">
        <div className="container-page flex flex-col items-start justify-between gap-3 py-6 text-xs text-[#6B7280] sm:flex-row sm:items-center">
          <p>
            © <CurrentYear /> {siteConfig.name} Inc. All rights reserved.
          </p>
          <p className="font-mono">
            One platform · Every way to access the web
          </p>
        </div>
      </div>
    </footer>
  );
}
