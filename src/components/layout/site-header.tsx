import { useEffect, useState } from 'react';
import { Logo } from '@/src/components/shared/logo';
import { MobileNav } from '@/src/components/layout/mobile-nav';
import { mainNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const { authenticated, navigate, routePath } = useCustomerAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={cn(
        'sticky top-0 z-40 w-full transition-[background-color,border-color,backdrop-filter] duration-200 border-b',
        scrolled
          ? 'border-[#101116]/10 bg-[#FAFAFA]/92 backdrop-blur-md'
          : 'border-transparent bg-[#FAFAFA]'
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-[#101116] focus:px-4 focus:py-2 focus:text-xs focus:font-medium focus:text-white"
      >
        Skip to content
      </a>

      <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-6 px-5 sm:px-8">
        <Logo
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        />

        <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-7">
          {mainNav.map((item) => {
            const isActive =
              item.href === '/#pipeline'
                ? routePath === '/'
                : item.href === '/docs'
                  ? routePath === '/docs' || routePath === '/documentation'
                  : item.href === '/api'
                    ? routePath === '/api' || routePath === '/api-docs'
                    : routePath.startsWith(item.href);

            return (
              <a
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.href);
                }}
                className={cn(
                  'text-[14px] font-medium transition-colors whitespace-nowrap shrink-0',
                  isActive
                    ? 'text-[#101116]'
                    : 'text-[#56585D] hover:text-[#101116]'
                )}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href={authenticated ? '/console' : '/login'}
            onClick={(e) => {
              e.preventDefault();
              navigate(authenticated ? '/console' : '/login');
            }}
            className="hidden sm:inline-flex px-2 py-1.5 text-[14px] font-medium text-[#56585D] transition-colors hover:text-[#101116] whitespace-nowrap"
          >
            {authenticated ? 'Console' : 'Sign in'}
          </a>
          <a
            href={authenticated ? '/console' : siteConfig.cta.primary.href}
            onClick={(e) => {
              if (authenticated) {
                e.preventDefault();
                navigate('/console');
              } else if (routePath !== '/') {
                e.preventDefault();
                navigate('/register');
              }
            }}
            className="hidden sm:inline-flex h-9 items-center justify-center rounded-lg bg-[#101116] px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-85 whitespace-nowrap"
          >
            {authenticated ? 'Open Console' : siteConfig.cta.primary.label}
          </a>
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
