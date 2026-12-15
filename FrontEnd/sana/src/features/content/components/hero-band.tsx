import Link from "next/link";
import { CalendarCheck, HeartHandshake } from "lucide-react";
import { HOME_CONTENT } from "@/content/home";

const { hero } = HOME_CONTENT;

const ACTION_CLASS =
  "inline-flex min-h-13 items-center justify-center gap-2 rounded-full border-2 border-white px-3 py-3 text-center text-xs font-bold uppercase transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 xl:px-5 xl:text-[13px]";

/**
 * Renders the campaign message and actions over the carousel.
 * @returns Rendered component.
 */
export default function HeroBand() {
  return (
    <div className="relative w-full px-[6%] pt-[56vw] pb-9 text-white md:w-[57%] md:py-14 md:pr-0 xl:w-1/2">
      <div className="max-w-[52rem]">
        <p className="flex items-center gap-2 whitespace-nowrap min-[360px]:gap-3 text-[10px] font-bold tracking-wider uppercase before:h-0.5 before:w-9 before:bg-accent after:h-0.5 after:w-9 after:bg-accent md:text-xs md:tracking-[0.15em] xl:text-[13px]">
          {hero.eyebrow}
        </p>

        <h1 className="my-5 text-[clamp(1.4rem,6.5vw,2.25rem)] leading-[1.1] font-extrabold tracking-[-0.044em] text-balance uppercase md:text-[clamp(2rem,3.15vw,4rem)]">
          {hero.title}
        </h1>

        <p className="max-w-[28em] text-[clamp(1rem,1.35vw,1.375rem)] leading-relaxed font-semibold text-balance">
          {hero.slogan}
        </p>

        <div className="mt-6 flex flex-col gap-3 md:max-w-[355px] xl:mt-8 xl:max-w-none xl:flex-row xl:flex-wrap">
          <Link href="/donaciones" className={`${ACTION_CLASS} bg-white text-navy hover:bg-primary-soft`}>
            <HeartHandshake size={20} className="shrink-0" aria-hidden />
            {hero.donateAction}
          </Link>

          <Link href="/solicitar-cita" className={`${ACTION_CLASS} hover:bg-white/15`}>
            <CalendarCheck size={20} className="shrink-0" aria-hidden />
            {hero.appointmentAction}
          </Link>
        </div>
      </div>
    </div>
  );
}
