import { CurrentYear } from '@/src/components/shared/current-year';
import { Logo } from '@/src/components/shared/logo';
import { footerNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function SiteFooter() {
  const { navigate } = useCustomerAuth();

  return (
    <footer className="border-t border-border bg-white text-foreground">
      <div className="container-page grid gap-12 py-16 lg:grid-cols-[1.2fr_2fr] lg:gap-16">
        <div className="flex max-w-xs flex-col items-start gap-5">
          <Logo
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          />
          <p className="text-sm leading-relaxed text-muted-foreground">
            {siteConfig.tagline}
          </p>
        </div>

        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4">
          {footerNav.map((group) => (
            <div key={group.title}>
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-foreground">
                {group.title}
              </h2>
              <ul className="mt-4 flex flex-col gap-3">
                {group.items.map((item) => {
                  const isInternal = item.href.startsWith('/');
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
                        className="text-sm text-muted-foreground transition-colors hover:text-brand-accent"
                      >
                        {item.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-border bg-secondary/50">
        <div className="container-page flex flex-col items-start justify-between gap-3 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center">
          <p>
            © <CurrentYear /> {siteConfig.name} Inc. All rights reserved.
          </p>
          <p className="font-mono text-muted-foreground">
            One platform · Every way to access the web
          </p>
        </div>
      </div>
    </footer>
  );
}
