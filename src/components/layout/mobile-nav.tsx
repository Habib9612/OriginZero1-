import { useEffect, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

const MOBILE_GROUPS = [
  {
    label: 'Product',
    items: [
      { label: 'Web Intelligence', href: '/product/web-intelligence' },
      { label: 'AI Model Intelligence', href: '/product/model-intelligence' },
      { label: 'Training Studio', href: '/product/training-studio' },
      { label: 'Temporal Intelligence', href: '/product/temporal-intelligence' },
      { label: 'Universal Connectors', href: '/product/connectors' },
      { label: 'Knowledge Spaces', href: '/product/knowledge-spaces' },
    ],
  },
  {
    label: 'Developers',
    items: [
      { label: 'REST API', href: '/api' },
      { label: 'MCP server', href: '/mcp' },
      { label: 'TypeScript SDK', href: '/developers/typescript-sdk' },
      { label: 'Python SDK', href: '/developers/python-sdk' },
      { label: 'Documentation', href: '/docs' },
    ],
  },
];

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>('Product');
  const { authenticated, navigate, routePath } = useCustomerAuth();

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth >= 1024) setOpen(false);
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
        aria-label={open ? 'Close menu' : 'Open menu'}
        className="inline-flex h-10 w-10 items-center justify-center cursor-pointer text-[#0e0d14]"
      >
        {open ? (
          <X className="h-5 w-5" aria-hidden="true" />
        ) : (
          <Menu className="h-5 w-5" aria-hidden="true" />
        )}
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-x-0 top-[68px] bottom-0 z-40 bg-[#0e0d14]/35"
          />
          <div
            id="mobile-primary-nav"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Navigation"
            className="fixed inset-x-0 top-[68px] z-50 max-h-[calc(100dvh-68px)] overflow-y-auto overscroll-contain border-b border-[#d8d2e2] bg-white px-5 py-5 shadow-[0_30px_80px_-45px_rgba(0,0,0,0.44)] sm:px-8"
          >
            <nav aria-label="Mobile" className="mx-auto flex max-w-[640px] flex-col gap-2">
              {MOBILE_GROUPS.map((group) => {
                const isExpanded = expandedGroup === group.label;
                return (
                  <div key={group.label} className="border-b border-[#d8d2e2] pb-2">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedGroup(isExpanded ? null : group.label)}
                      className="flex min-h-[44px] w-full items-center justify-between px-1 py-2 text-[15px] font-semibold text-[#0e0d14] cursor-pointer"
                    >
                      <span>{group.label}</span>
                      <ChevronDown
                        className={cn(
                          'size-4 text-[#4d4a57] transition-transform duration-150',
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
                                'flex min-h-[44px] items-center px-3 py-2 text-sm transition-colors',
                                isActive
                                  ? 'bg-[#f4ebfd] font-semibold text-[#0e0d14]'
                                  : 'text-[#4d4a57] hover:bg-[#f4ebfd] hover:text-[#0e0d14]'
                              )}
                            >
                              {item.label}
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex flex-col border-b border-[#d8d2e2] py-1">
                <a
                  href="/pricing"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavigate('/pricing');
                  }}
                  className="flex min-h-[44px] items-center px-1 text-[15px] font-semibold text-[#0e0d14] transition-colors hover:text-[#4b04d3]"
                >
                  Pricing
                </a>
                <a
                  href="/docs"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavigate('/docs');
                  }}
                  className="flex min-h-[44px] items-center px-1 text-[15px] font-semibold text-[#0e0d14] transition-colors hover:text-[#4b04d3]"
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
                    className="inline-flex min-h-[44px] w-full items-center justify-center bg-[#0e0d14] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#4b04d3]"
                  >
                    Open console
                  </a>
                ) : (
                  <>
                    <a
                      href="/register"
                      onClick={(e) => {
                        e.preventDefault();
                        handleNavigate('/register');
                      }}
                      className="inline-flex min-h-[44px] w-full items-center justify-center bg-[#0e0d14] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#4b04d3]"
                    >
                      Get API access
                    </a>
                    <a
                      href="/login"
                      onClick={(e) => {
                        e.preventDefault();
                        handleNavigate('/login');
                      }}
                      className="inline-flex min-h-[44px] w-full items-center justify-center border border-[#0e0d14] bg-white px-5 text-sm font-semibold text-[#0e0d14] transition-colors hover:bg-[#f4ebfd]"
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
