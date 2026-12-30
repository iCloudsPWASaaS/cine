"use client";

import { Trash2 } from "lucide-react";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteMovieSourceAction } from "@/app/admin/actions/movies";

export function DeleteSourceButton({
  id,
  movieId,
  iconSize = 13,
}: {
  id: string;
  movieId: string;
  iconSize?: number;
}) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          const fd = new FormData();
          fd.set("id", id);
          fd.set("movie_id", movieId);
          await deleteMovieSourceAction(fd);
          router.refresh();
        });
      }}
      className="btn-danger !px-2.5 !py-1.5 text-xs disabled:opacity-60"
      aria-label="Delete source"
    >
      <Trash2 size={iconSize} />
    </button>
  );
}
