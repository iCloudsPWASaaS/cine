import Link, { type LinkProps } from "next/link";
import { isValidElement, type ComponentProps, type ReactNode } from "react";

type SeoLinkProps = Omit<ComponentProps<typeof Link>, "title" | "href"> &
  LinkProps & {
    title?: string;
  };

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) {
    return textOf((node.props as { children?: ReactNode }).children);
  }
  return "";
}

export function SeoLink({ title, children, ...rest }: SeoLinkProps) {
  const label =
    title ||
    rest["aria-label"] ||
    textOf(children).trim() ||
    (typeof rest.href === "string" ? rest.href : "");

  return (
    <Link title={label || undefined} {...rest}>
      {children}
    </Link>
  );
}
