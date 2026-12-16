import { useEffect, useState } from 'react';
import { Logo } from '@/src/components/shared/logo';
import { MobileNav } from '@/src/components/layout/mobile-nav';
import { buttonVariants } from '@/src/components/ui/button';
import { mainNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const { authenticated, navigate, routePath } = useCustomerAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={cn(
        'sticky top-0 z-40 w-full border-b transition-[background-color,border-color,backdrop-filter] duration-200',
        scrolled
          ? 'border-border bg-background/85 backdrop-blur-xl backdrop-saturate-150 shadow-subtle'
          : 'border-transparent bg-transparent'
      )}
    >
      <div className="container-page flex h-16 items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <Logo
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        />

        {/* Zone 2: 5 concise single-line nav links */}
        <nav aria-label="Primary" className="hidden lg:flex items-center gap-7">
          {mainNav.map((item) => {
            const isActive =
              item.href === '/'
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
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.href);
                }}
                className={cn(
                  'relative text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 py-1',
                  isActive
                    ? 'text-foreground font-semibold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-brand-accent after:rounded-full'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Customer Console + Primary CTA Action */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href={authenticated ? '/console' : '/login'}
            onClick={(e) => {
              e.preventDefault();
              navigate(authenticated ? '/console' : '/login');
            }}
            className="hidden sm:inline-flex text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground whitespace-nowrap px-2 py-1.5"
          >
            {authenticated ? 'Console' : 'Sign In'}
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
            className={cn(buttonVariants({ size: 'default', variant: 'default' }), 'hidden sm:inline-flex shadow-sm')}
          >
            {authenticated ? 'Open Console' : siteConfig.cta.primary.label}
          </a>
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
