import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { mainNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { buttonVariants } from '@/src/components/ui/button';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const { authenticated, navigate, routePath } = useCustomerAuth();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="mobile-primary-nav"
        aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
        className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-white text-foreground transition-colors hover:bg-secondary cursor-pointer"
      >
        {open ? <X className="size-4" aria-hidden="true" /> : <Menu className="size-4" aria-hidden="true" />}
      </button>

      {open && (
        <div
          id="mobile-primary-nav"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile Navigation"
          className="fixed inset-x-0 top-16 z-50 border-b border-border bg-white/98 p-6 backdrop-blur-xl shadow-card"
        >
          <nav aria-label="Mobile" className="flex flex-col gap-1.5">
            {mainNav.map((item) => {
              const isActive =
                item.href === '/#features'
                  ? false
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
                    setOpen(false);
                    navigate(item.href);
                  }}
                  className={cn(
                    'flex min-h-[44px] items-center rounded-lg px-3.5 py-2 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-secondary font-semibold text-brand-accent ring-1 ring-border'
                      : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                  )}
                >
                  {item.label}
                </a>
              );
            })}
            <a
              href={authenticated ? '/console' : '/login'}
              onClick={(e) => {
                e.preventDefault();
                setOpen(false);
                navigate(authenticated ? '/console' : '/login');
              }}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'lg' }),
                'mt-3 w-full justify-center'
              )}
            >
              {authenticated ? 'Open Console' : 'Customer Sign In'}
            </a>
            <a
              href={authenticated ? '/console' : '/register'}
              onClick={(e) => {
                e.preventDefault();
                setOpen(false);
                navigate(authenticated ? '/console' : '/register');
              }}
              className={cn(
                buttonVariants({ size: 'lg', variant: 'default' }),
                'w-full justify-center font-semibold'
              )}
            >
              {authenticated ? 'Open Console' : siteConfig.cta.primary.label}
            </a>
          </nav>
        </div>
      )}
    </div>
  );
}
