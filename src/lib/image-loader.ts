interface ImageLoaderProps {
  src: string;
  width: number;
  quality?: number;
}

export default function imageLoader({ src, width }: ImageLoaderProps): string {
  if (src.startsWith("/")) return src;
  try {
    const url = new URL(src);
    if (url.hostname !== "image.tmdb.org") return src;
    const parts = url.pathname.split("/");
    if (parts.length < 5 || parts[1] !== "t" || parts[2] !== "p") return src;
    parts[3] =
      width <= 185
        ? "w185"
        : width <= 342
          ? "w342"
          : width <= 500
            ? "w500"
            : width <= 780
              ? "w780"
              : width <= 1280
                ? "w1280"
                : "original";
    url.pathname = parts.join("/");
    url.search = "";
    return url.toString();
  } catch {
    return src;
  }
}
