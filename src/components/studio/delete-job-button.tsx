"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Icons } from "@/components/ui/icons";
import { deleteStudioJob } from "@/app/(dashboard)/studio/actions";

export function DeleteJobButton({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState(false);

  const handleDelete = async () => {
    setPending(true);
    const result = await deleteStudioJob(jobId);
    if (result.error) {
      console.error("delete studio job:", result.error);
      setPending(false);
      setConfirming(false);
    } else {
      router.refresh();
    }
  };

  if (confirming) {
    return (
      <span className="flex items-center gap-4 sm:gap-2">
        <button
          onClick={handleDelete}
          disabled={pending}
          className="px-1.5 py-2.5 -mx-1.5 -my-2.5 text-[11px] text-danger hover:underline disabled:opacity-50 cursor-pointer"
        >
          {pending ? "Изтрива…" : "Потвърди"}
        </button>
        {!pending && (
          <button
            onClick={() => setConfirming(false)}
            className="px-1.5 py-2.5 -mx-1.5 -my-2.5 text-[11px] text-cream-faint hover:text-cream cursor-pointer"
          >
            Откажи
          </button>
        )}
      </span>
    );
  }

  return (
    <button
      onClick={() => setConfirming(true)}
      className="inline-flex items-center gap-1 px-1.5 py-2.5 -mx-1.5 -my-2.5 text-[11px] text-cream-faint hover:text-danger transition-colors cursor-pointer"
      aria-label="Изтрий видеото"
    >
      <Icons.trash className="size-3" />
      Изтрий
    </button>
  );
}
