"use client";

/**
 * Настройки → Връзки: one line per outside service. Everyone sees what works;
 * an owner can also put in a key of their own. The key is sent once, checked
 * with the service, and never comes back to the browser.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResyncButton } from "@/components/settings/resync-button";
import {
  CONNECTIONS,
  type ConnectionInfo,
  type ConnectionStatus,
  type ConnectionView,
} from "@/lib/connections-info";

export const STATUS_META: Record<
  ConnectionStatus,
  { tone: "success" | "warning" | "danger" | "neutral"; label: string; dot: string }
> = {
  ok: { tone: "success", label: "Свързан", dot: "bg-success" },
  attention: { tone: "warning", label: "Внимание", dot: "bg-warning" },
  error: { tone: "danger", label: "Не работи", dot: "bg-danger" },
  off: { tone: "neutral", label: "Изключено", dot: "bg-cream-faint" },
};

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("bg-BG", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Sofia" });
}

/** Whose key it is, in one short line. */
function keyLine(v: ConnectionView): string | null {
  if (v.source === "own") {
    const tail = v.last4 ? `, завършва на ${v.last4}` : "";
    const date = when(v.changedAt);
    return `Собствен ключ${tail}${date ? `, сложен на ${date}` : ""}`;
  }
  if (v.source === "server") return "Ключ от сървъра";
  return null;
}

export function ConnectionsList({
  views,
  canManage,
  canSave,
}: {
  views: ConnectionView[];
  canManage: boolean;
  /** False until the table for own keys exists (db/060). */
  canSave: boolean;
}) {
  const [open, setOpen] = React.useState<string | null>(null);
  return (
    <ul className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x">
      {CONNECTIONS.map((info) => {
        const view = views.find((v) => v.id === info.id);
        if (!view) return null;
        return (
          <ConnectionRow
            key={info.id}
            info={info}
            view={view}
            manage={canManage && canSave && info.getKey != null}
            open={open === info.id}
            onToggle={(next) => setOpen(next ? info.id : null)}
          />
        );
      })}
    </ul>
  );
}

function ConnectionRow({
  info,
  view,
  manage,
  open,
  onToggle,
}: {
  info: ConnectionInfo;
  view: ConnectionView;
  manage: boolean;
  open: boolean;
  onToggle: (next: boolean) => void;
}) {
  const meta = STATUS_META[view.status];
  const Icon = Icons[info.icon];
  const line = keyLine(view);
  const own = view.source === "own" || view.source === "broken";
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${meta.dot}`} />
      <span className="mt-0.5 shrink-0 rounded-md border border-brass/30 bg-brass/10 p-2 text-brass">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 text-sm font-medium text-cream">
            {info.name}
            <span className="ml-2 text-[11px] font-normal text-cream-faint">{info.meta}</span>
          </div>
          <Badge tone={meta.tone} className="shrink-0">
            {view.status === "ok" ? (
              <Icons.check className="size-3" aria-hidden />
            ) : view.status === "off" ? null : (
              <Icons.info className="size-3" aria-hidden />
            )}
            {meta.label}
          </Badge>
        </div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-cream-muted">{info.use}</p>
        <p
          className={
            view.status === "error"
              ? "mt-0.5 text-[12px] leading-relaxed text-danger"
              : view.status === "attention"
                ? "mt-0.5 text-[12px] leading-relaxed text-warning"
                : "mt-0.5 text-[12px] leading-relaxed text-cream-faint"
          }
        >
          {view.detail}
          {line ? <span className="text-cream-faint"> · {line}</span> : null}
        </p>
        {info.id === "cloudcart" && view.status === "ok" ? (
          <div className="mt-2">
            <ResyncButton />
          </div>
        ) : null}
        {manage && !open ? (
          <Button size="sm" variant="ghost" className="-ml-3 mt-1" onClick={() => onToggle(true)}>
            <Icons.edit /> {own ? "Смени ключа" : "Сложи свой ключ"}
          </Button>
        ) : null}
        {manage && open ? <KeyForm info={info} view={view} own={own} onClose={() => onToggle(false)} /> : null}
      </div>
    </li>
  );
}

function KeyForm({
  info,
  view,
  own,
  onClose,
}: {
  info: ConnectionInfo;
  view: ConnectionView;
  own: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [key, setKey] = React.useState("");
  const [from, setFrom] = React.useState(view.sender ?? "");
  const [busy, setBusy] = React.useState<"save" | "remove" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sureRemove, setSureRemove] = React.useState(false);
  const keyId = `key-${info.id}`;
  const fromId = `from-${info.id}`;

  async function send(method: "POST" | "DELETE") {
    if (busy) return;
    setBusy(method === "POST" ? "save" : "remove");
    setError(null);
    try {
      const res = await fetch("/api/settings/connections", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(method === "POST" ? { service: info.id, key, from } : { service: info.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; detail?: string; attention?: boolean };
      if (!res.ok) {
        setError(data.error && /[А-Яа-я]/.test(data.error) ? data.error : "Не се получи, опитай отново.");
        return;
      }
      setKey("");
      toast.success(method === "POST" ? `Новият ключ за ${info.name} е записан` : `${info.name} вече ползва ключа от сървъра`, {
        description:
          method === "POST" ? `${data.detail ?? ""} Започва да важи до минута.`.trim() : "Започва да важи до минута.",
      });
      onClose();
      router.refresh();
    } catch {
      setError("Няма връзка. Нищо не е сменено.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <form
      className="mt-2 space-y-3 rounded-md border border-line bg-surface/40 p-3"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void send("POST");
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={keyId}>Нов ключ за {info.name}</Label>
        <Input
          id={keyId}
          name={`connection-${info.id}`}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          disabled={busy !== null}
          aria-describedby={`${keyId}-help`}
          autoFocus
        />
        {info.getKey ? (
          <p id={`${keyId}-help`} className="text-[11px] leading-relaxed text-cream-faint">
            <a
              href={info.getKey.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-brass underline-offset-2 hover:underline"
            >
              Вземи ключ <Icons.external className="size-3" aria-hidden />
            </a>{" "}
            {info.getKey.hint}.
          </p>
        ) : null}
      </div>
      {info.needsSender ? (
        <div className="space-y-1.5">
          <Label htmlFor={fromId}>Подател</Label>
          <Input
            id={fromId}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder="DrinkBring <news@drinkbring.com>"
            disabled={busy !== null}
          />
        </div>
      ) : null}
      <p className="text-[11px] leading-relaxed text-cream-faint">
        Първо питаме {info.name} дали приема ключа. Ако не, нищо не се сменя. Ключът се пази шифрован и после никой не може да го види.
      </p>
      {error ? (
        <p role="alert" className="text-[12px] text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy !== null || key.trim().length < 8}>
          {busy === "save" ? <Icons.loader className="animate-spin" /> : <Icons.check />}
          {busy === "save" ? "Проверявам" : "Провери и запази"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={onClose}>
          Отказ
        </Button>
        {own ? (
          sureRemove ? (
            <Button type="button" size="sm" variant="danger" disabled={busy !== null} onClick={() => void send("DELETE")}>
              {busy === "remove" ? <Icons.loader className="animate-spin" /> : null}
              Да, върни ключа от сървъра
            </Button>
          ) : (
            <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setSureRemove(true)}>
              <Icons.undo /> Върни ключа от сървъра
            </Button>
          )
        ) : null}
      </div>
    </form>
  );
}
