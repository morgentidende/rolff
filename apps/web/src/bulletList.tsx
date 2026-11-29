/** Shared teal bullet/check list (privacy explainers, plan features, confirmations). */
export type BulletVariant = "dot" | "check";

export function BulletList({
  items,
  id,
  variant = "dot",
  className,
}: {
  items: readonly string[];
  id?: string;
  variant?: BulletVariant;
  className?: string;
}) {
  const cls = ["bullet-list", variant === "check" ? "check" : "", className].filter(Boolean).join(" ");
  return (
    <ul className={cls} id={id}>
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  );
}
