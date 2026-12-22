import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Heading, Text } from "@ds/components";

// הכותרת, הלוגו והניווט של NEXTHIRE הוסרו: המסכים מוצגים בתוך המעטפת המשותפת (AppShell ב-App.tsx)
export function PageLayout({ title, description, actions, children, narrow = false }: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  narrow?: boolean;
}) {
  const { pathname } = useLocation();
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => { content.current?.focus(); }, [pathname]);

  return (
    <div className="nh-shell" dir="rtl">
      <main id="main-content" ref={content} tabIndex={-1} className={"nh-page" + (narrow ? " nh-page-narrow" : "")}>
        <header className="nh-page-header">
          <div className="nh-heading-group">
            <Heading level={1}>{title}</Heading>
            {description && <Text>{description}</Text>}
          </div>
          {actions && <div className="nh-actions">{actions}</div>}
        </header>
        <div className="nh-content">{children}</div>
      </main>
    </div>
  );
}
