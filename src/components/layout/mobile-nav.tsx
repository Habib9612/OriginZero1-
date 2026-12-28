import { useEffect, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { headerNavGroups } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>('Product');
  const { authenticated, navigate, routePath } = useCustomerAuth();

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onResize = () => {
      if (window.innerWidth >= 1024) {
        setOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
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
        className="inline-flex size-11 items-center justify-center rounded-lg border border-[#101116]/15 bg-white text-[#101116] transition-colors hover:bg-[#F1F3F7] cursor-pointer"
      >
        {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-x-0 top-16 bottom-0 z-40 bg-[#101116]/35 backdrop-blur-[2px]"
          />
          <div
            id="mobile-primary-nav"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Navigation"
            className="fixed inset-x-0 top-16 z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b border-[#101116]/12 bg-[#FAFAFA] px-4 py-5 shadow-[0_24px_48px_-20px_rgba(16,17,22,0.32)] sm:px-6"
          >
            <nav aria-label="Mobile" className="mx-auto flex max-w-[640px] flex-col gap-2">
              {headerNavGroups.map((group) => {
                const isExpanded = expandedGroup === group.label;
                return (
                  <div key={group.label} className="border-b border-[#101116]/10 pb-2">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedGroup(isExpanded ? null : group.label)}
                      className="flex min-h-[44px] w-full items-center justify-between px-1 py-2 text-[15px] font-semibold text-[#101116] cursor-pointer"
                    >
                      <span>{group.label}</span>
                      <ChevronDown
                        className={cn(
                          'size-4 text-[#56585D] transition-transform duration-150',
                          isExpanded && 'rotate-180'
                        )}
                        aria-hidden="true"
                      />
                    </button>

                    {isExpanded && (
                      <div className="mt-1 flex flex-col gap-1 pb-1">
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
                                'flex min-h-[44px] flex-col justify-center rounded-lg px-3 py-2 transition-colors',
                                isActive
                                  ? 'bg-[#F1F3F7] text-[#101116]'
                                  : 'text-[#56585D] hover:bg-white hover:text-[#101116]'
                              )}
                            >
                              <div className="flex items-center gap-2">
                                <span className="text-[14px] font-medium text-[#101116]">
                                  {item.label}
                                </span>
                                {item.badge && (
                                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[#01654C]">
                                    {item.badge}
                                  </span>
                                )}
                              </div>
                              {item.description && (
                                <span className="mt-0.5 text-[12px] leading-snug text-[#56585D] line-clamp-2">
                                  {item.description}
                                </span>
                              )}
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex flex-col border-b border-[#101116]/10 py-1">
                <a
                  href="/pricing"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavigate('/pricing');
                  }}
                  className="flex min-h-[44px] items-center px-1 text-[15px] font-semibold text-[#101116] transition-colors hover:text-[#4A54B8]"
                >
                  Pricing &amp; Plans
                </a>
                <a
                  href="/docs"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavigate('/docs');
                  }}
                  className="flex min-h-[44px] items-center px-1 text-[15px] font-semibold text-[#101116] transition-colors hover:text-[#4A54B8]"
                >
                  Documentation
                </a>
              </div>

              <div className="flex flex-col gap-2.5 pt-3">
                {authenticated ? (
                  <a
                    href="/console"
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavigate('/console');
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#101116] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
                  >
                    Open Console
                  </a>
                ) : (
                  <>
                    <a
                      href="/register"
                      onClick={(e) => {
                        e.preventDefault();
                        handleNavigate('/register');
                      }}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#101116] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
                    >
                      {siteConfig.cta.primary.label}
                    </a>
                    <a
                      href="/login"
                      onClick={(e) => {
                        e.preventDefault();
                        handleNavigate('/login');
                      }}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-[#101116]/20 bg-white px-5 text-[14px] font-medium text-[#101116] transition-colors hover:border-[#101116]/50"
                    >
                      Sign in
                    </a>
                  </>
                )}
              </div>
            </nav>
          </div>
        </>
      )}
    </div>
  );
}
