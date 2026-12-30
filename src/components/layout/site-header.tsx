import { useEffect, useRef, useState } from 'react';
import { Logo } from '@/src/components/shared/logo';
import { MobileNav } from '@/src/components/layout/mobile-nav';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

const PRODUCT_LINKS = [
  { label: 'Web Intelligence', href: '/product/web-intelligence' },
  { label: 'AI Model Intelligence', href: '/product/model-intelligence' },
  { label: 'Training Studio', href: '/product/training-studio' },
  { label: 'Temporal Intelligence', href: '/product/temporal-intelligence' },
  { label: 'Universal Connectors', href: '/product/connectors' },
  { label: 'Knowledge Spaces', href: '/product/knowledge-spaces' },
];

const DEVELOPER_LINKS = [
  { label: 'REST API', href: '/api' },
  { label: 'MCP server', href: '/mcp' },
  { label: 'TypeScript SDK', href: '/developers/typescript-sdk' },
  { label: 'Python SDK', href: '/developers/python-sdk' },
  { label: 'Documentation', href: '/docs' },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<'product' | 'developers' | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { authenticated, navigate, routePath } = useCustomerAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpenDropdown(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleNavClick = (href: string) => {
    setOpenDropdown(null);
    navigate(href);
  };

  return (
    <header
      data-scrolled={scrolled ? 'true' : 'false'}
      className={cn(
        'sticky top-0 z-50 w-full bg-white transition-colors duration-300',
        scrolled && 'border-b border-[#d8d2e2]'
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:font-medium focus:text-[#0e0d14] focus:outline-2 focus:outline-offset-2 focus:outline-[#4b04d3]"
      >
        Skip to main content
      </a>

      <nav aria-label="Main" className="w-full">
        <div className="relative mx-auto flex h-[68px] w-full max-w-[1552px] items-center justify-between gap-6 px-[20px] md:px-[32px]">
          <div className="flex-none">
            <Logo
              href="/"
              onClick={(e) => {
                e.preventDefault();
                setOpenDropdown(null);
                navigate('/');
              }}
            />
          </div>

          <div ref={dropdownRef} className="hidden min-w-0 flex-1 lg:block">
            <ul className="m-0 flex list-none items-center gap-6 p-0">
              <li className="relative list-none">
                <button
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={openDropdown === 'product'}
                  data-state={openDropdown === 'product' ? 'open' : 'closed'}
                  onClick={() =>
                    setOpenDropdown(openDropdown === 'product' ? null : 'product')
                  }
                  className={cn(
                    'group/trigger inline-flex items-center gap-1 whitespace-nowrap no-underline bg-transparent border-0 cursor-pointer transition-colors duration-[180ms] text-sm font-medium focus-visible:outline-none focus-visible:underline',
                    routePath.startsWith('/product') || openDropdown === 'product'
                      ? 'text-[#4b04d3]'
                      : 'text-[#0e0d14] hover:text-[#4b04d3]'
                  )}
                >
                  <span>Product</span>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 transition-transform duration-[180ms]',
                      openDropdown === 'product' && 'rotate-180'
                    )}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </button>

                {openDropdown === 'product' && (
                  <div className="absolute top-full left-0 z-50 pt-2">
                    <div className="min-w-[240px] bg-white p-[15px] text-[#0e0d14] shadow-[0_30px_80px_-45px_rgba(0,0,0,0.44)] md:p-[21px]">
                      <ul className="m-0 flex list-none flex-col gap-1 p-0">
                        {PRODUCT_LINKS.map((item) => (
                          <li key={item.href}>
                            <a
                              href={item.href}
                              onClick={(e) => {
                                e.preventDefault();
                                handleNavClick(item.href);
                              }}
                              className="block whitespace-nowrap px-3 py-2 text-sm text-[#4d4a57] no-underline transition-colors duration-[180ms] hover:bg-[#f4ebfd] hover:text-[#0e0d14]"
                            >
                              {item.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </li>

              <li className="relative list-none">
                <button
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={openDropdown === 'developers'}
                  data-state={openDropdown === 'developers' ? 'open' : 'closed'}
                  onClick={() =>
                    setOpenDropdown(openDropdown === 'developers' ? null : 'developers')
                  }
                  className={cn(
                    'group/trigger inline-flex items-center gap-1 whitespace-nowrap no-underline bg-transparent border-0 cursor-pointer transition-colors duration-[180ms] text-sm font-medium focus-visible:outline-none focus-visible:underline',
                    routePath.startsWith('/developers') ||
                      routePath === '/api' ||
                      routePath === '/mcp' ||
                      routePath === '/docs' ||
                      openDropdown === 'developers'
                      ? 'text-[#4b04d3]'
                      : 'text-[#0e0d14] hover:text-[#4b04d3]'
                  )}
                >
                  <span>Developers</span>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 transition-transform duration-[180ms]',
                      openDropdown === 'developers' && 'rotate-180'
                    )}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </button>

                {openDropdown === 'developers' && (
                  <div className="absolute top-full left-0 z-50 pt-2">
                    <div className="min-w-[220px] bg-white p-[15px] text-[#0e0d14] shadow-[0_30px_80px_-45px_rgba(0,0,0,0.44)] md:p-[21px]">
                      <ul className="m-0 flex list-none flex-col gap-1 p-0">
                        {DEVELOPER_LINKS.map((item) => (
                          <li key={item.href}>
                            <a
                              href={item.href}
                              onClick={(e) => {
                                e.preventDefault();
                                handleNavClick(item.href);
                              }}
                              className="block whitespace-nowrap px-3 py-2 text-sm text-[#4d4a57] no-underline transition-colors duration-[180ms] hover:bg-[#f4ebfd] hover:text-[#0e0d14]"
                            >
                              {item.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </li>

              <li className="list-none">
                <a
                  href="/pricing"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavClick('/pricing');
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 whitespace-nowrap no-underline bg-transparent border-0 cursor-pointer transition-colors duration-[180ms] text-sm font-medium focus-visible:outline-none focus-visible:underline',
                    routePath === '/pricing'
                      ? 'text-[#4b04d3]'
                      : 'text-[#0e0d14] hover:text-[#4b04d3]'
                  )}
                >
                  Pricing
                </a>
              </li>
            </ul>
          </div>

          <div className="flex flex-none items-center gap-3">
            {!authenticated && (
              <span className="mr-3 hidden lg:block">
                <a
                  href="/login"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/login');
                  }}
                  className="inline-flex items-center gap-1 whitespace-nowrap no-underline transition-colors duration-[180ms] text-sm font-medium text-[#0e0d14] hover:text-[#4b04d3] focus-visible:outline-none focus-visible:underline"
                >
                  Sign in
                </a>
              </span>
            )}
            <a
              href={authenticated ? '/console' : '/register'}
              onClick={(e) => {
                e.preventDefault();
                navigate(authenticated ? '/console' : '/register');
              }}
              className="hidden sm:inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap no-underline box-border border h-11 px-5 py-2 text-sm font-semibold bg-[#0e0d14] text-white border-[#0e0d14] transition-[background-color,border-color,color] duration-[180ms] hover:bg-[#4b04d3] hover:border-[#4b04d3] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4b04d3]"
            >
              {authenticated ? 'Open console' : 'Get API access'}
            </a>
            <MobileNav />
          </div>
        </div>
      </nav>
    </header>
  );
}
