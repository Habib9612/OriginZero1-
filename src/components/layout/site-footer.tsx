import { CurrentYear } from '@/src/components/shared/current-year';
import { Logo } from '@/src/components/shared/logo';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

const FOOTER_COLUMNS = [
  {
    title: 'Product',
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
    title: 'Developers',
    items: [
      { label: 'REST API', href: '/api' },
      { label: 'MCP server', href: '/mcp' },
      { label: 'TypeScript SDK', href: '/developers/typescript-sdk' },
      { label: 'Python SDK', href: '/developers/python-sdk' },
      { label: 'Documentation', href: '/docs' },
    ],
  },
  {
    title: 'Company',
    items: [
      { label: 'Pricing', href: '/pricing' },
      { label: 'Sign in', href: '/login' },
      { label: 'Privacy', href: '/legal/privacy' },
      { label: 'Terms', href: '/legal/terms' },
      { label: 'Refunds', href: '/legal/refunds' },
      { label: 'Acceptable use', href: '/legal/acceptable-use' },
    ],
  },
];

export function SiteFooter() {
  const { navigate } = useCustomerAuth();

  return (
    <footer className="bg-[#0e0d14] py-14 text-white md:py-20">
      <div className="mx-auto grid w-full max-w-[1552px] grid-cols-2 gap-x-6 gap-y-12 px-[20px] md:grid-cols-6 md:px-[32px]">
        <div className="col-span-2 flex flex-col justify-between gap-8 md:col-span-3">
          <Logo
            dark
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          />
          <p className="text-sm leading-5 text-[#cfc9dc]">
            © <CurrentYear /> OriginZero
          </p>
        </div>

        {FOOTER_COLUMNS.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <p className="text-base leading-[1.5938rem] font-semibold text-white">
              {group.title}
            </p>
            <ul className="m-0 mt-3 list-none p-0">
              {group.items.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(item.href);
                    }}
                    className="inline-block py-1.5 text-sm text-[#cfc9dc] no-underline underline-offset-4 transition-colors hover:text-white hover:underline"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  );
}
