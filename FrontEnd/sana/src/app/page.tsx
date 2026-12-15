import { Suspense } from "react";
import {
  HeartHandshake,
  ShieldCheck,
  Users,
} from "lucide-react";
import PublicHeader from "@/components/navigation/public-header";
import PublicFooter from "@/components/navigation/public-footer";
import PendingContentNotice from "@/components/feedback/pending-content-notice";
import { FEATURES } from "@/config/features";
import { HOME_CONTENT } from "@/content/home";
import AboutSection from "@/features/content/components/about-section";
import DonationCallout from "@/features/content/components/donation-callout";
import GallerySection from "@/features/content/components/gallery-section";
import HeroBand from "@/features/content/components/hero-band";
import HeroCarousel from "@/features/content/components/hero-carousel";
import HomeNews from "@/features/content/components/home-news";
import NewsSectionSkeleton from "@/features/content/components/news-section-skeleton";
import ServicesShowcase from "@/features/content/components/services-showcase";
import TeamSection from "@/features/content/components/team-section";
import TeamWatermark from "@/features/content/components/team-watermark";
import ValuesPath from "@/features/content/components/values-path";
import {
  getPublicBanners,
  getPublicContent,
  getPublicGallery,
} from "@/features/content/services/public-content-service";

/**
 * Defines module-level values for programs and services and team and news and gallery.
 */
const { programs, services, team, news, gallery } = HOME_CONTENT;

/**
 * Defines the program icons.
 */
const PROGRAM_ICONS = [HeartHandshake, ShieldCheck, Users];

/**
 * Defines the colors.
 */
const COLORS = {
  pink: "#eb5886",
};

/**
 * Renders the home page.
 * @returns Rendered component.
 */
export default async function HomePage() {
  const [content, galleryImages, banners] = await Promise.all([
    getPublicContent(),
    getPublicGallery(),
    getPublicBanners(),
  ]);

  return (
    <div className="flex min-h-full flex-col">
      <PublicHeader />

      <main className="flex-1">
        {/* HERO — campañas */}
        <HeroCarousel
          slides={banners.map((banner) => ({
            key: String(banner.id),
            src: banner.imageUrl,
            alt: banner.imageAlt,
          }))}
        >
          <HeroBand />
        </HeroCarousel>

        {/* QUIÉNES SOMOS — image band, mission and vision */}
        <AboutSection mission={content.mission} vision={content.vision} />

        {/* VALORES — path over a symbol backdrop */}
        <ValuesPath values={content.values} />

        {/* PROGRAMAS — celeste. Hidden by FEATURES.programs (src/config/features.ts). */}
        {FEATURES.programs && (
          <section id="programs" className="bg-support-blue py-20">
            <div className="relative mx-auto max-w-6xl px-6">
              <h2 className="text-center font-display text-4xl font-extrabold text-navy">
                {programs.title}
              </h2>

              {content.programs.length === 0 && (
                <PendingContentNotice className="mx-auto mt-10 max-w-xl justify-center" />
              )}

              <div className="mt-12 grid gap-6 md:grid-cols-3">
                {content.programs.map((program, index) => {
                  const Icon =
                    PROGRAM_ICONS[index % PROGRAM_ICONS.length] ?? HeartHandshake;

                  return (
                    <article
                      key={program.id}
                      className="bg-white p-7"
                    >
                      <div className="flex h-12 w-12 items-center justify-center bg-navy text-white">
                        <Icon size={22} aria-hidden />
                      </div>

                      <h3 className="mt-5 font-display text-xl font-bold text-text">
                        {program.title}
                      </h3>

                      <p className="mt-3 text-sm leading-relaxed text-text-muted">
                        {program.description}
                      </p>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* SERVICIOS — blanco */}
        <section id="services" className="mx-auto max-w-6xl px-6 py-20">
          <h2
            className="font-display text-4xl font-extrabold"
            style={{ color: COLORS.pink }}
          >
            {services.title}
          </h2>

          {content.services.length > 0 ? (
            <ServicesShowcase services={content.services} />
          ) : (
            <PendingContentNotice className="mt-8" />
          )}
        </section>

        {/* EQUIPO — azul marino */}
        <section
          id="team"
          aria-label={team.title}
          className="relative isolate overflow-x-clip bg-navy py-20"
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_15%_10%,rgba(67,172,182,0.35),transparent_45%),radial-gradient(circle_at_90%_85%,rgba(235,88,134,0.18),transparent_40%)]"
          />
          <TeamWatermark />
          <div className="relative mx-auto max-w-6xl px-6">
            {content.team.length > 0 ? (
              <TeamSection
                members={content.team}
                titles={{
                  staff: team.staffTitle,
                  professional: team.professionalTitle,
                }}
              />
            ) : (
              <>
                <h2 className="font-display text-4xl font-extrabold text-white">
                  {team.title}
                </h2>
                <PendingContentNotice className="mt-8" />
              </>
            )}
          </div>
        </section>

        {/* NOTICIAS — crema */}
        <Suspense fallback={<NewsSectionSkeleton title={news.title} />}>
          <HomeNews />
        </Suspense>

        {/* GALERÍA — rosa suave */}
        <GallerySection
          images={galleryImages}
          labels={gallery}
          emptyState={<PendingContentNotice className="mt-8" />}
        />

        {/* DONACIONES — rosa */}
        <DonationCallout />
      </main>

      <PublicFooter />
    </div>
  );
}
