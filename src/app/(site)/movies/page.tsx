import type { Metadata } from "next";
import { BrowseView } from "@/components/site/browse-view";
import { getCategories } from "@/lib/queries";

export const dynamic = "force-dynamic";

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) || "";
}

async function getCurrentCategory(slug: string) {
  if (!slug) return null;
  const categories = await getCategories();
  return categories.find((item) => item.slug === slug) || null;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = await searchParams;
  const currentCategory = await getCurrentCategory(first(params.category));
  if (currentCategory) {
    return {
      title: currentCategory.name,
      description:
        currentCategory.description ||
        `Browse ${currentCategory.name.toLowerCase()} on Cinewood.`,
    };
  }
  return {
    title: "Movies",
    description: "Browse every movie in the Cinewood library.",
  };
}

export default async function MoviesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const year = first(params.year);
  const country = first(params.country);
  const scope = [year, country].filter(Boolean);
  const currentCategory = await getCurrentCategory(first(params.category));

  const heading = currentCategory
    ? scope.length > 0
      ? `${currentCategory.name} from ${scope.join("/")}`
      : currentCategory.name
    : scope.length > 0
      ? `Movies from ${scope.join("/")}`
      : "Movies";

  const description = currentCategory
    ? scope.length > 0
      ? `Browse ${currentCategory.name} from ${scope.join(" and ")}.`
      : currentCategory.description ||
        `Browse ${currentCategory.name} titles in the Cinewood library.`
    : scope.length > 0
      ? `Browse movies from ${scope.join(" and ")}.`
      : "Feature films across every genre, decade and mood.";

  return (
    <BrowseView
      searchParams={params}
      actionPath="/movies"
      defaultSort="latest"
      heading={heading}
      description={description}
      hideFilters={scope.length > 0}
    />
  );
}
