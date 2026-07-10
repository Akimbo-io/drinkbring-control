"use client";

/**
 * Owner-only team management (Настройки → Екип). Add a member with a temporary
 * password, flip roles (owner ⇄ worker), and activate/deactivate accounts.
 * Every change calls the owner-gated /api/members endpoints and re-pulls the
 * page so the list and the Дневник stay in sync.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import type { Member } from "@/lib/members";

function formatWhen(iso: string | null): string {
  if (!iso) return "няма данни";
  return new Date(iso).toLocaleString("bg-BG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });
}

/** A readable temp password the owner can hand over (no ambiguous chars). */
function generatePassword(): string {
  const chars = "abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789";
  const out: string[] = [];
  const rnd = new Uint32Array(12);
  crypto.getRandomValues(rnd);
  for (let i = 0; i < 12; i++) out.push(chars[rnd[i] % chars.length]);
  return out.join("");
}

export function MembersManager({
  members,
  currentUserId,
}: {
  members: Member[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<"owner" | "worker">("worker");
  const [busy, setBusy] = React.useState(false);
  const [rowBusy, setRowBusy] = React.useState<string | null>(null);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/members/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          password,
          display_name: name.trim(),
          role,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Добавянето не успя", { description: data.error ?? "Опитай отново." });
        return;
      }
      toast.success("Членът е добавен", {
        description: `${name.trim()} може да влезе с този имейл и временната парола.`,
      });
      setName("");
      setEmail("");
      setPassword("");
      setRole("worker");
      router.refresh();
    } catch (err) {
      toast.error("Добавянето не успя", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function patch(userId: string, body: { role?: string; active?: boolean }, label: string) {
    if (rowBusy) return;
    setRowBusy(userId);
    try {
      const res = await fetch(`/api/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Промяната не успя", { description: data.error ?? "Опитай отново." });
        return;
      }
      toast.success(label);
      router.refresh();
    } catch (err) {
      toast.error("Промяната не успя", { description: (err as Error).message });
    } finally {
      setRowBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <form
        onSubmit={invite}
        className="rounded-md border border-line bg-surface/40 p-4 space-y-3"
      >
        <div className="text-sm text-cream font-medium">Добави член на екипа</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="m-name">Име</Label>
            <Input
              id="m-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Иван Петров"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-email">Имейл</Label>
            <Input
              id="m-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ivan@drinkbring.com"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-pass">Временна парола</Label>
            <div className="flex gap-2">
              <Input
                id="m-pass"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="поне 8 знака"
                required
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="shrink-0"
                onClick={() => setPassword(generatePassword())}
              >
                Генерирай
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-role">Роля</Label>
            <select
              id="m-role"
              value={role}
              onChange={(e) => setRole(e.target.value === "owner" ? "owner" : "worker")}
              className="flex h-10 w-full rounded-md border border-line bg-ink-2 px-3 text-sm text-cream hover:border-line-strong focus:border-brass focus:outline-none cursor-pointer"
            >
              <option value="worker">Работник</option>
              <option value="owner">Собственик</option>
            </select>
          </div>
        </div>
        <p className="text-[11px] text-cream-faint">
          Работникът вижда и работи по таблото. Собственикът може и да управлява
          екипа. Дай имейла и временната парола на човека, той ще ги смени след
          първия вход.
        </p>
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Icons.loader className="animate-spin" /> : <Icons.plus />}
            Добави член
          </Button>
        </div>
      </form>

      <div className="overflow-hidden rounded-md border border-line">
        <Table>
          <THead>
            <Tr>
              <Th>Член</Th>
              <Th>Роля</Th>
              <Th>Статус</Th>
              <Th className="hidden md:table-cell">Последен вход</Th>
              <Th>
                <span className="sr-only">Действия</span>
              </Th>
            </Tr>
          </THead>
          <TBody>
            {members.map((m) => {
              const isSelf = m.userId === currentUserId;
              const disabled = rowBusy === m.userId || isSelf;
              return (
                <Tr key={m.userId}>
                  <Td>
                    <div className="text-sm text-cream">
                      {m.displayName ?? "няма име"}
                      {isSelf ? (
                        <span className="ml-1.5 text-[11px] text-cream-faint">(ти)</span>
                      ) : null}
                    </div>
                    <div className="font-mono text-[11px] text-cream-faint">{m.email ?? "без имейл"}</div>
                  </Td>
                  <Td>
                    <Badge tone={m.role === "owner" ? "info" : "neutral"}>
                      {m.role === "owner" ? "собственик" : "работник"}
                    </Badge>
                  </Td>
                  <Td>
                    <Badge tone={m.active ? "success" : "neutral"}>
                      {m.active ? "активен" : "спрян"}
                    </Badge>
                  </Td>
                  <Td className="hidden whitespace-nowrap text-xs text-cream-muted md:table-cell">
                    {formatWhen(m.lastSignInAt)}
                  </Td>
                  <Td className="text-right">
                    {isSelf ? null : (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            patch(
                              m.userId,
                              { role: m.role === "owner" ? "worker" : "owner" },
                              m.role === "owner" ? "Вече е работник" : "Вече е собственик",
                            )
                          }
                        >
                          {m.role === "owner" ? "Направи работник" : "Направи собственик"}
                        </Button>
                        <Button
                          variant={m.active ? "ghost" : "outline"}
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            patch(
                              m.userId,
                              { active: !m.active },
                              m.active ? "Достъпът е спрян" : "Достъпът е възстановен",
                            )
                          }
                        >
                          {m.active ? "Спри достъпа" : "Възстанови"}
                        </Button>
                      </div>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      </div>
    </div>
  );
}
