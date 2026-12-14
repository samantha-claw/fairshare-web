"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { motion } from "framer-motion";
import { Menu, X, ChevronRight, Users, Wallet, Receipt, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { PwaInstallButton } from "@/components/pwa/pwa-install";

export function HeroSection() {
  const tLanding = useTranslations("landing");
  const [menuState, setMenuState] = React.useState(false);
  const [scrolled, setScrolled] = React.useState(false);
  const mobileMenuRef = React.useRef<HTMLDivElement>(null);
  const menuButtonRef = React.useRef<HTMLButtonElement>(null);
  const homeLinkRef = React.useRef<HTMLAnchorElement>(null);

  // #211: Safari does not move focus to a button on a pointer click, so an ordinary close with focus
  // inside the menu dropped focus to the body and the next Tab restarted at the top of the page.
  // Hand focus to the toggle, which stays visible at this width, but only when it would otherwise be
  // lost inside the closing menu: never steal it from somewhere else, and never scroll.
  const toggleMenu = () => {
    if (menuState && mobileMenuRef.current?.contains(document.activeElement)) {
      menuButtonRef.current?.focus({ preventScroll: true });
    }
    setMenuState(!menuState);
  };

  // Close the menu at lg. Keep its children visible until this handler runs so the
  // browser cannot discard focus before we can hand it to the always-visible logo.
  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const closeWhenWide = (matches: boolean) => {
      if (!matches) return;
      if (mobileMenuRef.current?.contains(document.activeElement)) {
        homeLinkRef.current?.focus({ preventScroll: true });
      }
      setMenuState(false);
    };
    closeWhenWide(wide.matches);
    const onChange = (event: MediaQueryListEvent) => closeWhenWide(event.matches);
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);

  const menuItems = [
    { name: tLanding("nav.features"), href: "#features" },
    { name: tLanding("nav.howItWorks"), href: "#how-it-works" },
    { name: tLanding("nav.testimonials"), href: "#testimonials" },
    { name: tLanding("nav.faq"), href: "#faq" },
  ];

  React.useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    const scrollOptions: AddEventListenerOptions = { passive: true };
    window.addEventListener("scroll", handleScroll, scrollOptions);
    return () => window.removeEventListener("scroll", handleScroll, scrollOptions);
  }, []);

  return (
    <>
      {/* Header */}
      <header>
        <nav
          data-state={menuState && "active"}
          className="group fixed z-50 w-full pt-2"
        >
          <div
            className={cn(
              "mx-auto max-w-6xl rounded-2xl px-4 transition-all duration-300 sm:px-6",
              scrolled &&
                "bg-surface/80 backdrop-blur-xl border border-border shadow-sm"
            )}
          >
            <div
              className={cn(
                "relative flex flex-wrap items-center justify-between gap-6 py-4 duration-200",
                scrolled && "lg:py-3"
              )}
            >
              {/* Logo */}
              <Link
                href="/"
                ref={homeLinkRef}
                aria-label={tLanding("nav.home")}
                className="flex items-center gap-2"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-text-primary">
                  <Wallet className="h-4 w-4 text-surface" />
                </div>
                <span className="text-lg font-semibold text-text-primary">
                  FairShare
                </span>
              </Link>

              {/* Mobile menu button */}
              <button
                ref={menuButtonRef}
                onClick={toggleMenu}
                aria-label={menuState ? tLanding("nav.closeMenu") : tLanding("nav.openMenu")}
                aria-expanded={menuState}
                aria-controls="mobile-menu"
                className="relative z-20 -m-2.5 -mr-4 block cursor-pointer p-2.5 lg:hidden"
              >
                <Menu className="m-auto size-6 duration-200 group-data-[state=active]:rotate-180 group-data-[state=active]:scale-0 group-data-[state=active]:opacity-0" />
                <X className="absolute inset-0 m-auto size-6 -rotate-180 scale-0 opacity-0 duration-200 group-data-[state=active]:rotate-0 group-data-[state=active]:scale-100 group-data-[state=active]:opacity-100" />
              </button>

              {/* Desktop navigation */}
              <div className="hidden lg:block">
                <ul className="flex gap-8 text-sm">
                  {menuItems.map((item, index) => (
                    <li key={index}>
                      <Link
                        href={item.href}
                        className="text-text-secondary hover:text-text-primary block duration-150"
                      >
                        <span>{item.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Desktop CTA */}
              <div className="hidden lg:flex items-center gap-3">
                <PwaInstallButton className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-2" />
                <LanguageSwitcher />
                <Link
                  href="/login"
                  className="text-sm font-medium text-text-secondary hover:text-text-primary transition-colors"
                >
                  {tLanding("cta.ctaSecondary")}
                </Link>
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-full bg-text-primary px-4 py-2 text-sm font-medium text-surface shadow-sm transition-all hover:opacity-90"
                >
                  {tLanding("hero.getStarted")}
                  <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                </Link>
              </div>

              {/* Mobile menu content */}
              <div id="mobile-menu" ref={mobileMenuRef} className="bg-surface group-data-[state=active]:block mb-6 hidden w-full flex-wrap items-center justify-end space-y-4 rounded-2xl border border-border p-6 shadow-xl">
                <div>
                  <ul className="space-y-4 text-base">
                    {menuItems.map((item, index) => (
                      <li key={index}>
                        <Link
                          href={item.href}
                          className="text-text-secondary hover:text-text-primary block duration-150"
                          onClick={() => setMenuState(false)}
                        >
                          <span>{item.name}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex w-full flex-col gap-3 sm:flex-row">
                  {/* #25: the desktop row has the language switcher; the mobile menu is where a
                      phone visitor looks for it, and it was the one control missing from here. */}
                  <div className="flex items-center justify-center rounded-lg border border-border px-2">
                    <LanguageSwitcher />
                  </div>
                  <PwaInstallButton className="inline-flex items-center justify-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-2" />
                  <Link
                    href="/login"
                    className="inline-flex items-center justify-center rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-2"
                    onClick={() => setMenuState(false)}
                  >
                    {tLanding("cta.ctaSecondary")}
                  </Link>
                  <Link
                    href="/register"
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-text-primary px-4 py-2 text-sm font-medium text-surface shadow-sm transition-all hover:opacity-90"
                    onClick={() => setMenuState(false)}
                  >
                    {tLanding("hero.getStarted")}
                    <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </nav>
      </header>

      {/* Hero Content */}
      <main className="overflow-x-hidden">
        <section className="relative min-h-screen flex items-center pt-32 pb-20 px-4 sm:px-6">
          {/* Background gradient */}
          <div className="absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-gradient-to-b from-background via-background to-surface" />
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[600px] rounded-full bg-border/30 blur-3xl" />
          </div>

          <div className="mx-auto max-w-6xl w-full">
            <div className="flex flex-col items-center text-center">
              {/* Beta badge */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
                className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-4 py-1.5 text-sm"
              >
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-positive opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-positive" />
                </span>
                <span className="text-text-secondary">{tLanding("heroSection.betaBadge")}</span>
              </motion.div>

              {/* Headline */}
              <motion.h1
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.1 }}
                className="max-w-4xl text-4xl font-bold tracking-tight text-text-primary sm:text-5xl md:text-6xl lg:text-7xl"
              >
                {tLanding("heroSection.headline")}{" "}
                <span className="bg-gradient-to-r from-text-primary via-text-secondary to-text-tertiary bg-clip-text text-transparent">
                  {tLanding("heroSection.headlineHighlight")}
                </span>
              </motion.h1>

              {/* Subtitle */}
              <motion.p
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.2 }}
                className="mt-6 max-w-2xl text-lg text-text-secondary sm:text-xl"
              >
                {tLanding("heroSection.subtitle")}
              </motion.p>

              {/* CTA buttons */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.3 }}
                className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row"
              >
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-full bg-text-primary px-8 py-4 text-base font-medium text-surface shadow-lg transition-all hover:opacity-90 hover:shadow-xl"
                >
                  {tLanding("heroSection.ctaPrimary")}
                  <ArrowRight className="h-5 w-5 rtl:rotate-180" />
                </Link>
                <Link
                  href="#how-it-works"
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-8 py-4 text-base font-medium text-text-primary transition-colors hover:bg-surface-2"
                >
                  {tLanding("heroSection.ctaSecondary")}
                </Link>
              </motion.div>

              {/* Stats preview. #26: each figure is a single run like "10K+", and in an RTL page the
                  trailing plus is a neutral character, so bidi moves it to the other side and the
                  figure reads "+10K". dir="ltr" isolates the run so the intended order holds.
                  #184: the figures are catalog entries now, so each locale writes its own wording
                  instead of the Arabic hero showing English K/M abbreviations. */}
              <motion.div
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.5 }}
                className="mt-16 grid grid-cols-3 gap-8 text-center"
              >
                <div>
                  <div dir="ltr" className="text-2xl font-bold text-text-primary sm:text-3xl">{tLanding("heroSection.statUsersValue")}</div>
                  <div className="text-sm text-text-secondary">{tLanding("heroSection.statUsers")}</div>
                </div>
                <div>
                  <div dir="ltr" className="text-2xl font-bold text-text-primary sm:text-3xl">{tLanding("heroSection.statTrackedValue")}</div>
                  <div className="text-sm text-text-secondary">{tLanding("heroSection.statTracked")}</div>
                </div>
                <div>
                  <div dir="ltr" className="text-2xl font-bold text-text-primary sm:text-3xl">{tLanding("heroSection.statCountriesValue")}</div>
                  <div className="text-sm text-text-secondary">{tLanding("heroSection.statCountries")}</div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
