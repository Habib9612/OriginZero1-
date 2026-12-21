import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Logo } from '@/src/components/shared/logo';
import { MobileNav } from '@/src/components/layout/mobile-nav';
import { headerNavGroups } from '@/src/config/navigation';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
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

  const productGroup = headerNavGroups.find((g) => g.label === 'Product');
  const developerGroup = headerNavGroups.find((g) => g.label === 'Developers');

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

      <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-8 px-5 sm:px-8">
        {/* Zone 1: Brand Wordmark */}
        <Logo
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setOpenDropdown(null);
            navigate('/');
          }}
        />

        {/* Zone 2: Navigation Links (4-5 items with structured dropdowns) */}
        <nav
          ref={dropdownRef}
          aria-label="Main navigation"
          className="hidden lg:flex items-center gap-6"
        >
          {/* Product Dropdown */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={openDropdown === 'product'}
              onClick={() => setOpenDropdown(openDropdown === 'product' ? null : 'product')}
              className={cn(
                'flex items-center gap-1.5 text-[14px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                routePath.startsWith('/product') || openDropdown === 'product'
                  ? 'text-[#101116]'
                  : 'text-[#56585D] hover:text-[#101116]'
              )}
            >
              <span>Product</span>
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  openDropdown === 'product' && 'rotate-180'
                )}
                aria-hidden="true"
              />
            </button>

            {openDropdown === 'product' && productGroup && (
              <div className="absolute top-full left-0 mt-3 w-[560px] rounded-xl border border-[#101116]/10 bg-white p-4 shadow-xl grid grid-cols-2 gap-2 animate-in fade-in-50 zoom-in-95 duration-150 z-50">
                {productGroup.items.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick(item.href);
                    }}
                    className="group block rounded-lg p-2.5 transition-colors hover:bg-neutral-50"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#101116] group-hover:text-blue-600">
                        {item.label}
                      </span>
                      {item.badge && (
                        <span className="text-[11px] font-medium text-blue-600">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    {item.description && (
                      <p className="mt-0.5 text-[11px] leading-tight text-[#56585D] line-clamp-2">
                        {item.description}
                      </p>
                    )}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Developers Dropdown */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={openDropdown === 'developers'}
              onClick={() => setOpenDropdown(openDropdown === 'developers' ? null : 'developers')}
              className={cn(
                'flex items-center gap-1.5 text-[14px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                routePath.startsWith('/developers') || routePath === '/api' || routePath === '/mcp' || openDropdown === 'developers'
                  ? 'text-[#101116]'
                  : 'text-[#56585D] hover:text-[#101116]'
              )}
            >
              <span>Developers</span>
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  openDropdown === 'developers' && 'rotate-180'
                )}
                aria-hidden="true"
              />
            </button>

            {openDropdown === 'developers' && developerGroup && (
              <div className="absolute top-full left-0 mt-3 w-[460px] rounded-xl border border-[#101116]/10 bg-white p-4 shadow-xl grid grid-cols-2 gap-2 animate-in fade-in-50 zoom-in-95 duration-150 z-50">
                {developerGroup.items.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick(item.href);
                    }}
                    className="group block rounded-lg p-2.5 transition-colors hover:bg-neutral-50"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#101116] group-hover:text-blue-600">
                        {item.label}
                      </span>
                    </div>
                    {item.description && (
                      <p className="mt-0.5 text-[11px] leading-tight text-[#56585D] line-clamp-2">
                        {item.description}
                      </p>
                    )}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Direct Links */}
          <a
            href="/pricing"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('/pricing');
            }}
            className={cn(
              'text-[14px] font-medium transition-colors whitespace-nowrap shrink-0',
              routePath === '/pricing'
                ? 'text-[#101116]'
                : 'text-[#56585D] hover:text-[#101116]'
            )}
          >
            Pricing
          </a>

          <a
            href="/docs"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('/docs');
            }}
            className={cn(
              'text-[14px] font-medium transition-colors whitespace-nowrap shrink-0',
              routePath.startsWith('/docs')
                ? 'text-[#101116]'
                : 'text-[#56585D] hover:text-[#101116]'
            )}
          >
            Docs
          </a>
        </nav>

        {/* Zone 3: Primary Action & Auth */}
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
            href={authenticated ? '/console' : '/register'}
            onClick={(e) => {
              e.preventDefault();
              navigate(authenticated ? '/console' : '/register');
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
