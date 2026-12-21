import { useEffect, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { headerNavGroups } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { buttonVariants } from '@/src/components/ui/button';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>('Product');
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

  const handleNavigate = (href: string) => {
    setOpen(false);
    navigate(href);
  };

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
          className="fixed inset-x-0 top-16 z-50 max-h-[calc(100vh-4rem)] overflow-y-auto border-b border-border bg-white/98 p-5 backdrop-blur-xl shadow-xl"
        >
          <nav aria-label="Mobile" className="flex flex-col gap-3">
            {headerNavGroups.map((group) => {
              const isExpanded = expandedGroup === group.label;
              return (
                <div key={group.label} className="border-b border-border/60 pb-2">
                  <button
                    type="button"
                    onClick={() => setExpandedGroup(isExpanded ? null : group.label)}
                    className="flex w-full items-center justify-between py-2 text-sm font-semibold text-foreground cursor-pointer"
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={cn(
                        'size-4 text-muted-foreground transition-transform duration-150',
                        isExpanded && 'rotate-180'
                      )}
                      aria-hidden="true"
                    />
                  </button>

                  {isExpanded && (
                    <div className="mt-1 flex flex-col gap-1 pl-2">
                      {group.items.map((item) => {
                        const isActive = routePath === item.href;
                        return (
                          <a
                            key={item.href}
                            href={item.href}
                            onClick={(e) => {
                              e.preventDefault();
                              handleNavigate(item.href);
                            }}
                            className={cn(
                              'flex flex-col py-1.5 px-2 rounded-md text-xs font-medium transition-colors',
                              isActive
                                ? 'bg-secondary text-foreground font-semibold'
                                : 'text-muted-foreground hover:text-foreground'
                            )}
                          >
                            <span className="font-medium text-foreground">{item.label}</span>
                            {item.description && (
                              <span className="text-[11px] text-muted-foreground line-clamp-1">{item.description}</span>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="flex flex-col gap-1.5 pt-1">
              <a
                href="/pricing"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate('/pricing');
                }}
                className="py-2 text-sm font-semibold text-foreground"
              >
                Pricing & Plans
              </a>
              <a
                href="/docs"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate('/docs');
                }}
                className="py-2 text-sm font-semibold text-foreground"
              >
                Documentation
              </a>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <a
                href={authenticated ? '/console' : '/login'}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate(authenticated ? '/console' : '/login');
                }}
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'lg' }),
                  'w-full justify-center'
                )}
              >
                {authenticated ? 'Open Console' : 'Customer Sign In'}
              </a>
              <a
                href={authenticated ? '/console' : '/register'}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate(authenticated ? '/console' : '/register');
                }}
                className={cn(
                  buttonVariants({ size: 'lg', variant: 'default' }),
                  'w-full justify-center font-semibold'
                )}
              >
                {authenticated ? 'Open Console' : siteConfig.cta.primary.label}
              </a>
            </div>
          </nav>
        </div>
      )}
    </div>
  );
}
