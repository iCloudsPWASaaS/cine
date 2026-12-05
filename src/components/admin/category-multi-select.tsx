"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Category } from "@/lib/types";

interface CategoryMultiSelectProps {
  categories: Category[];
  selectedIds?: string[];
}

export function CategoryMultiSelect({
  categories,
  selectedIds = [],
}: CategoryMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set(selectedIds),
  );
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = (id: string) => {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedNames = categories
    .filter((category) => checked.has(category.id))
    .map((category) => category.name);

  const summary =
    selectedNames.length === 0
      ? "Uncategorised"
      : selectedNames.length <= 2
        ? selectedNames.join(", ")
        : `${selectedNames.length} categories selected`;

  return (
    <div className="relative" ref={boxRef}>
      <span className="label">Categories</span>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="input flex items-center justify-between gap-2 text-left"
      >
        <span
          className={`truncate ${checked.size ? "text-white" : "text-white/40"}`}
        >
          {summary}
        </span>
        <ChevronDown
          size={15}
          className={`shrink-0 text-white/40 transition ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div
        role="listbox"
        aria-multiselectable="true"
        className={`absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-white/10 bg-[#11141d] p-2 shadow-2xl shadow-black/50 ${
          open ? "" : "hidden"
        }`}
      >
        {categories.length > 0 ? (
          categories.map((category) => (
            <label
              key={category.id}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-white/70 transition hover:bg-white/5"
            >
              <input
                type="checkbox"
                name="category_ids"
                value={category.id}
                checked={checked.has(category.id)}
                onChange={() => toggle(category.id)}
                className="h-4 w-4 accent-[#f2c86b]"
              />
              {category.name}
            </label>
          ))
        ) : (
          <p className="px-2.5 py-2 text-xs text-white/35">
            No categories yet. Create one under Categories first.
          </p>
        )}
      </div>
    </div>
  );
}
