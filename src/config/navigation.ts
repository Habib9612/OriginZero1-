export interface NavItem {
  label: string;
  href: string;
}

export const mainNav: NavItem[] = [
  { label: 'Pipeline', href: '/#pipeline' },
  { label: 'API', href: '/api' },
  { label: 'MCP', href: '/mcp' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Docs', href: '/docs' },
];

export interface FooterGroup {
  title: string;
  items: NavItem[];
}

export const footerNav: FooterGroup[] = [
  {
    title: 'Platform',
    items: [
      { label: 'Unified API', href: '/api' },
      { label: 'Pipeline Walkthrough', href: '/#pipeline' },
      { label: 'Console Preview', href: '/#console-preview' },
      { label: 'Pricing', href: '/pricing' },
    ],
  },
  {
    title: 'Developers',
    items: [
      { label: 'MCP Protocol Server', href: '/mcp' },
      { label: 'Documentation', href: '/docs' },
      { label: 'Live Console', href: '/console' },
      { label: 'OpenAPI 3.1 Spec', href: '/openapi.json' },
    ],
  },
  {
    title: 'AI Discovery',
    items: [
      { label: 'llms.txt', href: '/llms.txt' },
      { label: 'llms-full.txt', href: '/llms-full.txt' },
      { label: 'agents.json', href: '/agents.json' },
      { label: 'MCP Descriptor', href: '/.well-known/mcp.json' },
    ],
  },
  {
    title: 'Legal & Access',
    items: [
      { label: 'Sign In / Register', href: '/login' },
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms of Service', href: '/terms' },
      { label: 'Acceptable Use', href: '/acceptable-use' },
    ],
  },
];
