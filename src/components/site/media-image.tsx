import Image from "next/image";
import { getInitials } from "@/lib/utils";

interface MediaImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  title?: string;
  priority?: boolean;
  loading?: "eager" | "lazy";
  width?: number;
  height?: number;
  sizes?: string;
}

export function MediaImage({
  src,
  alt,
  className,
  title,
  priority,
  loading,
  width = 500,
  height = 750,
  sizes = "(max-width: 640px) 50vw, (max-width: 768px) 33vw, (max-width: 1024px) 25vw, (max-width: 1280px) 17vw, 180px",
}: MediaImageProps) {
  if (!src) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-white/10 via-white/[0.04] to-transparent ${className || ""}`}
      >
        <span className="display text-3xl text-white/30">
          {getInitials(title || alt || "CW")}
        </span>
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      title={title || alt}
      width={width}
      height={height}
      sizes={sizes}
      loading={priority ? "eager" : loading || "lazy"}
      fetchPriority={priority ? "high" : undefined}
      priority={priority}
      decoding="async"
      className={className}
    />
  );
}
