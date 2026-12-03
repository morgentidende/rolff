/** Shared teal bullet/check list (privacy explainers, plan features, confirmations). */
export type BulletVariant = "dot" | "check";
export type BulletItem = string | { text: string; met?: boolean; status?: string };

export function BulletList({
  items,
  id,
  variant = "dot",
  className,
  live,
  labelledBy,
}: {
  items: readonly BulletItem[];
  id?: string;
  variant?: BulletVariant;
  className?: string;
  /** Polite live region for a checklist that updates as the user types. */
  live?: boolean;
  labelledBy?: string;
}) {
  const cls = ["bullet-list", variant === "check" ? "check" : "", className].filter(Boolean).join(" ");
  return (
    <ul className={cls} id={id} aria-live={live ? "polite" : undefined} aria-labelledby={labelledBy}>
      {items.map((item) => {
        const text = typeof item === "string" ? item : item.text;
        const met = typeof item === "string" ? undefined : item.met;
        const status = typeof item === "string" ? undefined : item.status;
        const state = met === true ? "met" : met === false ? "unmet" : undefined;
        return (
          <li key={text} className={state}>
            {status ? <span className="sr-only">{status}. </span> : null}
            {text}
          </li>
        );
      })}
    </ul>
  );
}
