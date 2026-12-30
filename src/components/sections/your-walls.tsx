import fortressImg from '@/src/assets/images/your_walls_fortress_1798592185928.jpg';

const SOVEREIGN_ITEMS = [
  { title: 'Self-host the entire platform', text: 'Nothing leaves your infrastructure.' },
  { title: 'Bring your own API keys', text: 'We never see your provider credentials.' },
  { title: 'Connect local models', text: 'Train and run AI with zero external calls.' },
  { title: 'Full audit trail', text: 'Every retrieval, every dataset record, every delta.' },
] as const;

export function YourWalls() {
  return (
    <section className="relative isolate overflow-clip bg-[#dec7f8] pt-[72px] text-[#0e0d14] md:pt-[128px] lg:pb-[128px]">
      <div className="mx-auto w-full max-w-[1552px] px-[20px] md:px-[32px]">
        <h2 className="max-w-[640px] text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] md:text-[3.25rem] lg:text-[4rem] xl:max-w-[760px]">
          Your keys. Your models. Your walls.
        </h2>

        <div className="mt-12 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:mt-24 lg:max-w-[540px] 2xl:max-w-[640px]">
          {SOVEREIGN_ITEMS.map((item) => (
            <div key={item.title}>
              <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em]">
                {item.title}
              </h3>
              <p className="mt-2 text-base leading-[1.5938rem] text-[#0e0d14]">{item.text}</p>
            </div>
          ))}
        </div>
      </div>

      <img
        src={fortressImg}
        alt="A round fortress wall with one lime server safe at its centre"
        width={2624}
        height={1744}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="-z-10 mt-8 w-full lg:absolute lg:right-[-20%] lg:bottom-0 lg:mt-0 lg:h-full lg:w-[74%] lg:object-contain lg:object-right lg:[mask-image:linear-gradient(to_right,transparent,black_20%)]"
      />
    </section>
  );
}
