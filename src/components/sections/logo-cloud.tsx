import { ecosystemStack, ecosystemTitle } from '@/src/data/home';

export function LogoCloud() {
  return (
    <section aria-labelledby="ecosystem-title" className="border-t border-border py-12 sm:py-16">
      <div className="container-page">
        <h2 id="ecosystem-title" className="text-center text-xs font-mono uppercase tracking-[0.14em] text-muted-foreground">
          {ecosystemTitle}
        </h2>
        <ul className="mt-8 grid grid-cols-2 items-center gap-x-6 gap-y-6 sm:grid-cols-4 lg:grid-cols-8">
          {ecosystemStack.map((name) => (
            <li
              key={name}
              className="flex items-center justify-center text-sm font-semibold tracking-tight text-muted-foreground transition-colors hover:text-foreground"
            >
              {name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
