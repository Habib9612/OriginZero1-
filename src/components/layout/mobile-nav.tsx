import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { mainNav } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { buttonVariants } from '@/src/components/ui/button';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const { authenticated, navigate } = useCustomerAuth();

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
        className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted"
      >
        {open ? <X className="size-4" /> : <Menu className="size-4" />}
      </button>

      {open && (
        <div className="fixed inset-x-0 top-16 z-50 border-b border-border bg-background/95 p-6 backdrop-blur-xl shadow-float">
          <nav aria-label="Mobile" className="flex flex-col gap-3">
            {mainNav.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  setOpen(false);
                  navigate(item.href);
                }}
                className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {item.label}
              </a>
            ))}
            <a
              href={authenticated ? '/console' : '/login'}
              onClick={(e) => {
                e.preventDefault();
                setOpen(false);
                navigate(authenticated ? '/console' : '/login');
              }}
              className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'mt-2 w-full justify-center')}
            >
              {authenticated ? 'Open Workspace Console' : 'Customer Sign In'}
            </a>
            <a
              href={authenticated ? '/console' : '/register'}
              onClick={(e) => {
                e.preventDefault();
                setOpen(false);
                navigate(authenticated ? '/console' : '/register');
              }}
              className={cn(buttonVariants({ size: 'lg', variant: 'default' }), 'w-full justify-center')}
            >
              {authenticated ? 'Open Workspace Console' : siteConfig.cta.primary.label}
            </a>
          </nav>
        </div>
      )}
    </div>
  );
}
