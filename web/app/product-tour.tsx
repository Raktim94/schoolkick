"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

// Hero product preview: the order-to-bill journey as five real screens (sample data).
// Every panel is in the HTML, inactive ones are `hidden`, so crawlers and no-JS readers get all of them.
// It is a set of screenshots, not a live connection to a running restaurant.

type Stop = { id: string; tab: string; step: string; what: string; src: string; alt: string; w: number; h: number };

const STOPS: Stop[] = [{"id": "overview", "tab": "Overview", "step": "See the school day", "what": "Review attendance, the recent trend and items needing attention.", "src": "/s/dashboard-desktop.webp", "alt": "SchoolKick school overview with attendance and class registers", "w": 1440, "h": 1587}, {"id": "register", "tab": "Register", "step": "Take attendance", "what": "Mark the usual case in one action, then handle the exceptions.", "src": "/s/teacher-roster-mobile.webp", "alt": "SchoolKick teacher attendance register with fictional learners", "w": 375, "h": 2264}, {"id": "families", "tab": "Families", "step": "Keep families connected", "what": "Guardians check linked learners in a browser, with no app to install.", "src": "/s/guardian-mobile.webp", "alt": "SchoolKick family view of linked learner attendance", "w": 375, "h": 812}, {"id": "fees", "tab": "Fees", "step": "Keep fee records together", "what": "Track invoices, office-recorded cash, check and ACH payments, receipts and refunds.", "src": "/s/fees-staff-desktop.webp", "alt": "SchoolKick school office fee and invoice records", "w": 1440, "h": 1768}, {"id": "import", "tab": "Import", "step": "Check before importing", "what": "Review every CSV row before saving learner records.", "src": "/s/import-check-desktop.webp", "alt": "SchoolKick CSV import validation with row-level results", "w": 1440, "h": 919}];

const STEP_MS = 5500;

export function ProductTour({ tourHref }: { tourHref: string }) {
  const [active, setActive] = useState(0);
  const [touched, setTouched] = useState(false); // animate panels only after the first switch, never on first paint (keeps LCP fast)
  const [stopped, setStopped] = useState(false); // visitor chose a tab or pressed pause
  const [hovering, setHovering] = useState(false);
  const [inView, setInView] = useState(false);
  const [reduced, setReduced] = useState(true);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const el = root.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const playing = !reduced && !stopped && !hovering && inView;

  // Auto-play: step to the next screen every few seconds while it is on screen and the visitor has not taken over.
  useEffect(() => {
    if (!playing) return;
    const id = window.setTimeout(() => { setTouched(true); setActive((a) => (a + 1) % STOPS.length); }, STEP_MS);
    return () => window.clearTimeout(id);
  }, [playing, active]);

  function choose(i: number) { setTouched(true); setStopped(true); setActive(i); }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const last = STOPS.length - 1;
    let next = active;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = active === last ? 0 : active + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = active === 0 ? last : active - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else return;
    e.preventDefault();
    choose(next);
    tabs.current[next]?.focus();
  }

  const stop = STOPS[active];

  return (
    <div
      className="or-tour"
      ref={root}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocusCapture={() => setHovering(true)}
      onBlurCapture={() => setHovering(false)}
    >
      <div className="or-win">
        <div className="or-win-bar">
          <span className="or-win-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="or-win-pill" aria-hidden="true">Interactive preview: pick any screen</span>
          <span className="or-win-badge">Sample data</span>
        </div>

        <div className="or-tour-tabs" role="tablist" aria-label="SchoolKick product screens" onKeyDown={onKey}>
          {STOPS.map((s, i) => (
            <button
              key={s.id}
              ref={(el) => { tabs.current[i] = el; }}
              type="button"
              role="tab"
              id={`or-tour-t-${s.id}`}
              aria-controls={`or-tour-p-${s.id}`}
              aria-selected={i === active}
              tabIndex={i === active ? 0 : -1}
              onClick={() => choose(i)}
            >
              <span aria-hidden="true">0{i + 1}</span>
              {s.tab}
              {i === active && playing && <i key={`p-${active}`} className="or-tour-prog" style={{ animationDuration: `${STEP_MS}ms` }} aria-hidden="true" />}
            </button>
          ))}
        </div>

        <div className="or-tour-stage">
          {STOPS.map((s, i) => (
            <div key={s.id} role="tabpanel" id={`or-tour-p-${s.id}`} aria-labelledby={`or-tour-t-${s.id}`} hidden={i !== active} className={touched ? "or-tour-panel is-anim" : "or-tour-panel"}>
              <Image
                src={s.src}
                alt={s.alt}
                width={s.w}
                height={s.h}
                sizes="(min-width: 1100px) 1000px, 96vw"
                quality={78}
                priority={i === 0}
                fetchPriority={i === 0 ? "high" : "auto"}
                loading={i === 0 ? undefined : "lazy"}
                className="or-tour-img"
              />
            </div>
          ))}
        </div>

        <div className="or-win-foot">
          <p className="or-tour-caption" aria-live={playing ? "off" : "polite"}>
            <strong>{stop.step}.</strong> {stop.what}
          </p>
          <div className="or-win-actions">
            {!reduced && (
              <button type="button" className="or-tour-toggle" aria-pressed={!stopped} onClick={() => setStopped((v) => !v)}>
                {stopped ? "Play tour" : "Pause tour"}
              </button>
            )}
            <Link prefetch={false} href={tourHref}>Explore the product →</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
