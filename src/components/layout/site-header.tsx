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
  const { authenticated, navigate } = useCustomerAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handlePrimaryClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const section = document.getElementById('access');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => {
        const emailInput = document.getElementById('access-email') as HTMLInputElement | null;
        emailInput?.focus();
      }, 350);
    }
  };

  return (
    <header
      className={cn(
        'sticky top-0 z-40 w-full border-b transition-[background-color,border-color,backdrop-filter] duration-200',
        scrolled
          ? 'border-border bg-background/80 backdrop-blur-xl backdrop-saturate-150'
          : 'border-transparent bg-transparent'
      )}
    >
      <div className="container-page flex h-16 items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <Logo />

        {/* Zone 2: 5 concise single-line nav links */}
        <nav aria-label="Primary" className="hidden lg:flex items-center gap-7">
          {mainNav.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground whitespace-nowrap shrink-0"
            >
              {item.label}
            </a>
          ))}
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
            href={siteConfig.cta.primary.href}
            onClick={handlePrimaryClick}
            className={cn(buttonVariants({ size: 'default' }), 'hidden sm:inline-flex')}
          >
            {siteConfig.cta.primary.label}
          </a>
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
