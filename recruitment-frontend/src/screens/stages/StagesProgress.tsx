import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import "./StagesProgress.css";

export interface StageStep {
  /** ה-id של כרטיס השלב בעמוד */
  anchorId: string;
  label: string;
  /** למשל "3 קריטריונים · 20%" */
  meta: string;
  /** מה חסר כדי שהשלב יהיה מוכן לוועדה. ריק = מוכן */
  problems: string[];
  /** שלב חובה (תנאי סף / השכלה) */
  mandatory?: boolean;
}

/**
 * פס ההתקדמות של השלבים והקריטריונים: נשאר בראש המסך בזמן הגלילה בין השלבים.
 * מראה באיזה שלב עומדים עכשיו (לפי הגלילה), כמה שלבים כבר מוכנים, ומה חסר בכל אחד.
 * לחיצה על שלב קופצת לכרטיס שלו.
 */
export function StagesProgress({
  steps,
  warnings = [],
  action,
}: {
  steps: StageStep[];
  /** בעיות של המשרה כולה, למשל סכום משקלי השלבים */
  warnings?: string[];
  action?: ReactNode;
}) {
  const barRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const anchors = steps.map((step) => step.anchorId).join("|");

  // השלב הנוכחי = האחרון שראש הכרטיס שלו כבר עבר את הפס. בתחתית העמוד: האחרון
  useEffect(() => {
    const ids = anchors ? anchors.split("|") : [];
    let frame = 0;
    const update = () => {
      frame = 0;
      const offset = (barRef.current?.offsetHeight ?? 0) + 32;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      let current = 0;
      ids.forEach((id, index) => {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top - offset <= 0) current = index;
      });
      setActive(atBottom && ids.length > 0 ? ids.length - 1 : current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [anchors]);

  if (steps.length === 0) return null;

  const readyCount = steps.filter((step) => step.problems.length === 0).length;
  const allReady = readyCount === steps.length && warnings.length === 0;
  const current = steps[Math.min(active, steps.length - 1)];
  const goTo = (id: string) => {
    const element = document.getElementById(id);
    if (!element) return;
    const offset = (barRef.current?.offsetHeight ?? 0) + 16;
    window.scrollTo({ top: element.getBoundingClientRect().top + window.scrollY - offset, behavior: "smooth" });
  };

  return (
    <nav ref={barRef} className="stages-progress" aria-label="התקדמות השלבים והקריטריונים">
      <div className="stages-progress__head">
        <div className="stages-progress__where">
          <span className="stages-progress__count">{`שלב ${active + 1} מתוך ${steps.length}`}</span>
          <span className="stages-progress__current">{current.label}</span>
          <span className="stages-progress__meta">{current.meta}</span>
        </div>
        <div className="stages-progress__ready">
          <span className={allReady ? "stages-progress__ok" : undefined}>
            {`${readyCount} מתוך ${steps.length} שלבים מוכנים`}
          </span>
          {action}
        </div>
      </div>

      <div className="stages-progress__track" aria-hidden="true">
        <span
          className={`stages-progress__fill${allReady ? " stages-progress__fill--done" : ""}`}
          style={{ width: `${(readyCount / steps.length) * 100}%` }}
        />
      </div>

      <ol className="stages-progress__steps">
        {steps.map((step, index) => {
          const ready = step.problems.length === 0;
          const classes = [
            "stages-progress__step",
            index === active && "stages-progress__step--active",
            ready ? "stages-progress__step--ready" : "stages-progress__step--attention",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <li key={step.anchorId}>
              <button
                type="button"
                className={classes}
                aria-current={index === active ? "step" : undefined}
                title={ready ? "השלב מוכן" : step.problems.join("\n")}
                onClick={() => goTo(step.anchorId)}
              >
                <span className="stages-progress__dot">{ready ? "✓" : index + 1}</span>
                <span className="stages-progress__text">
                  <span className="stages-progress__label">
                    {step.label}
                    {step.mandatory && <span className="stages-progress__lock"> · חובה</span>}
                  </span>
                  <span className="stages-progress__sub">{ready ? step.meta : step.problems[0]}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {warnings.length > 0 && (
        <p className="stages-progress__warning" role="status">
          {warnings.join(" · ")}
        </p>
      )}
    </nav>
  );
}
