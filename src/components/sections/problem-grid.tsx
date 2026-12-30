import priceTagImg from '@/src/assets/images/problem_price_tag_1798592184308.jpg';
import frozenGlobeImg from '@/src/assets/images/problem_frozen_globe_1798592185109.jpg';
import craneImg from '@/src/assets/images/problem_crane_1798592185091.jpg';

export function ProblemGrid() {
  return (
    <section className="pt-[72px] md:pt-[128px]">
      <div className="mx-auto w-full max-w-[1552px] px-[20px] md:px-[32px]">
        <h2 className="max-w-[900px] text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] text-[#0e0d14] md:text-[3.25rem] lg:text-[4rem]">
          Every AI on Earth is blind between requests.
        </h2>
      </div>

      <div className="mt-12 grid md:mt-20 md:grid-cols-2">
        <article className="relative flex flex-col overflow-hidden bg-[#4a04d3] text-white md:col-span-2 md:min-h-[620px] md:flex-row md:items-end">
          <div className="bg-[#4a04d3] md:absolute md:inset-y-0 md:right-0 md:w-[62%] md:[mask-image:linear-gradient(to_right,transparent,black_16%)]">
            <img
              src={priceTagImg}
              alt="A price tag breaking apart into loose squares"
              width={2048}
              height={1536}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full object-cover md:h-full"
            />
          </div>
          <div className="relative w-full px-5 pt-8 pb-12 md:w-[46%] md:p-12 lg:p-16 2xl:pl-[max(4rem,calc((100vw-1488px)/2))]">
            <h3 className="text-balance text-[2.25rem] leading-[1.12] font-semibold tracking-[-0.035em] text-white md:text-[3.25rem] lg:text-[4rem]">
              Agents act on a world that no longer exists.
            </h3>
            <p className="mt-6 max-w-[430px] text-lg leading-[1.55] tracking-[-0.005em] text-white">
              Your agent fetched the page yesterday. The price changed an hour ago. It answers with
              total confidence — and it’s wrong.
            </p>
          </div>
        </article>

        <article className="flex flex-col overflow-hidden bg-[#ebd3fc] text-[#0e0d14]">
          <div className="bg-[#ebd3fc]">
            <img
              src={frozenGlobeImg}
              alt="The Earth frozen inside a block of ice"
              width={2048}
              height={1536}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full object-cover"
            />
          </div>
          <div className="mt-auto px-5 pt-6 pb-12 md:p-12 lg:p-16 lg:pt-8">
            <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] md:text-[2rem]">
              Models freeze the day they were trained.
            </h3>
            <p className="mt-4 max-w-[520px] text-lg leading-[1.55] tracking-[-0.005em]">
              Your fine-tuned model learned the world as it was. The world kept moving. Nobody told
              it.
            </p>
          </div>
        </article>

        <article className="flex flex-col overflow-hidden bg-[#0e0d14] text-white">
          <div className="px-5 pt-12 pb-8 md:p-12 lg:p-16 lg:pb-8">
            <h3 className="text-balance text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-white md:text-[2rem]">
              Everyone pays browser prices for text.
            </h3>
            <p className="mt-4 max-w-[520px] text-lg leading-[1.55] tracking-[-0.005em] text-white">
              Most platforms render every page in a headless browser — the most expensive way to
              read the web — even when a simple fetch would do.
            </p>
          </div>
          <div className="mt-auto bg-[#0e0d14]">
            <img
              src={craneImg}
              alt="A giant tower crane lifting a single sheet of paper"
              width={2048}
              height={1536}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full object-cover"
            />
          </div>
        </article>
      </div>
    </section>
  );
}
