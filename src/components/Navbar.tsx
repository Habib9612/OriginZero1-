import {OriginZeroLogo} from './OriginZeroLogo';

export function Navbar() {
  const scrollToAccess = () => {
    const section = document.getElementById('access');
    if (section) {
      section.scrollIntoView({behavior: 'smooth'});
      setTimeout(() => {
        const emailInput = document.getElementById('access-email') as HTMLInputElement | null;
        emailInput?.focus();
      }, 350);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-3.5 lg:px-10">
        <a
          href="#top"
          className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded"
        >
          <OriginZeroLogo className="h-6 w-6 shrink-0" />
          <span>OriginZero</span>
        </a>

        <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600">
          <a
            href="#why-better"
            className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-zinc-950 hover:underline underline-offset-4"
          >
            Why OriginZero
          </a>
          <a
            href="#calculator"
            className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-zinc-950 hover:underline underline-offset-4"
          >
            Compute Savings
          </a>
          <a
            href="#router"
            className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-zinc-950 hover:underline underline-offset-4"
          >
            Router Lab
          </a>
          <a
            href="#architecture"
            className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-zinc-950 hover:underline underline-offset-4"
          >
            Architecture
          </a>
          <a
            href="#pricing"
            className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-zinc-950 hover:underline underline-offset-4"
          >
            Pricing
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={scrollToAccess}
            className="whitespace-nowrap shrink-0 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
          >
            Get API Access
          </button>
        </div>
      </div>
    </header>
  );
}
