"use client";

/**
 * Настройки → Връзка с Claude. Owners make a personal secret link per person
 * (POST /api/settings/mcp-tokens), see it ONCE with copy buttons and the setup
 * steps for claude.ai / Claude desktop / Claude Code, and stop links („Спри“,
 * PATCH /api/settings/mcp-tokens/[id]). Workers only see how it works.
 * Server side: src/app/api/mcp/[token]/route.ts, src/lib/mcp/*.
 */
import * as React from "react";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import type { McpTokenView } from "@/lib/mcp/token-core";

export type ConnectorMember = { userId: string; name: string; email: string | null };

function formatWhen(iso: string | null): string {
  if (!iso) return "още не";
  return new Date(iso).toLocaleString("bg-BG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = React.useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      toast.error("Копирането не успя", { description: "Маркирай текста и го копирай ръчно." });
    }
  }
  return (
    <Button type="button" size="sm" variant="secondary" className="shrink-0" onClick={copy} aria-label={label}>
      {done ? <Icons.check /> : <Icons.copy />}
      {done ? "Копирано" : "Копирай"}
    </Button>
  );
}

export function ClaudeLinkReveal({ url, label, onClose }: { url: string; label: string; onClose: () => void }) {
  const command = `claude mcp add --transport http drinkbring ${url}`;
  return (
    <div
      className="space-y-4 rounded-md border border-brass/40 bg-brass/5 p-4"
      role="region"
      aria-labelledby="claude-reveal-h"
    >
      <div className="flex items-start gap-2.5">
        <Icons.alert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <div>
          <div id="claude-reveal-h" className="text-sm font-medium text-cream">
            Връзката за {label} е готова. Копирай я сега: показва се само веднъж.
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-cream-faint">
            Който има този линк, работи по таблото с правата на {label}. Изпрати го само на този човек, лично.
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="claude-url">Линк за Claude</Label>
        <div className="flex gap-2">
          <Input
            id="claude-url"
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 font-mono text-xs"
          />
          <CopyButton value={url} label="Копирай линка" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-cream">claude.ai или Claude за компютър</div>
          <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-cream-muted">
            <li>Отвори Настройки, после Connectors и избери „Add custom connector“.</li>
            <li>Напиши име DrinkBring и постави линка в полето за адрес (URL).</li>
            <li>Натисни „Add“. В нов чат включи DrinkBring от бутона с инструментите и питай на български.</li>
          </ol>
        </div>
        <div className="min-w-0 space-y-1.5">
          <div className="text-xs font-medium text-cream">Claude Code (един ред в терминала)</div>
          <div className="flex gap-2">
            <code className="block min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-line bg-ink-2 px-3 py-2.5 font-mono text-[11px] text-cream-muted">
              {command}
            </code>
            <CopyButton value={command} label="Копирай командата" />
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Готово, скрий линка
        </Button>
      </div>
    </div>
  );
}

export function ClaudeConnectorCard({
  canManage,
  members,
  initialTokens,
}: {
  canManage: boolean;
  members: ConnectorMember[];
  initialTokens: McpTokenView[];
}) {
  const [tokens, setTokens] = React.useState(initialTokens);
  const [userId, setUserId] = React.useState(members[0]?.userId ?? "");
  const [label, setLabel] = React.useState(members[0]?.name ?? "");
  const [busy, setBusy] = React.useState(false);
  const [reveal, setReveal] = React.useState<{ url: string; label: string } | null>(null);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const [rowBusy, setRowBusy] = React.useState<string | null>(null);

  function pickMember(id: string) {
    setUserId(id);
    const m = members.find((x) => x.userId === id);
    if (m) setLabel(m.name);
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !userId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/settings/mcp-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, label: label.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Връзката не беше създадена", { description: data.message ?? data.error ?? "Опитай отново." });
        return;
      }
      setReveal({ url: data.url, label: data.record?.label ?? label });
      setTokens((prev) => [data.record as McpTokenView, ...prev]);
    } catch (err) {
      toast.error("Връзката не беше създадена", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (rowBusy) return;
    setRowBusy(id);
    try {
      const res = await fetch(`/api/settings/mcp-tokens/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revoked: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Спирането не успя", { description: data.message ?? data.error ?? "Опитай отново." });
        return;
      }
      setTokens((prev) =>
        prev.map((t) => (t.id === id ? { ...t, revoked: true, revokedAt: data.revokedAt ?? new Date().toISOString() } : t)),
      );
      toast.success("Връзката е спряна", { description: "Claude вече няма достъп през този линк." });
    } catch (err) {
      toast.error("Спирането не успя", { description: (err as Error).message });
    } finally {
      setRowBusy(null);
      setConfirmId(null);
    }
  }

  return (
    <Card id="claude" aria-labelledby="claude-h" className="scroll-mt-20">
      <CardHeader>
        <div>
          <CardTitle id="claude-h">Връзка с Claude</CardTitle>
          <CardDescription>
            Ползвай таблото направо от Claude: питай за цени при конкурентите, продукти, „За одобрение“,
            блога и плана за социалните мрежи, и прави чернови. Всеки човек има свой таен линк, Claude
            работи с неговите права и всичко се записва в Дневника. Цени, публикуване и триене остават
            само в таблото.
          </CardDescription>
        </div>
        <Icons.sparkles className="size-5 shrink-0 text-brass" />
      </CardHeader>
      <CardContent className="space-y-5">
        {!canManage ? (
          <p className="text-xs text-cream-faint">
            Линковете за Claude ги прави собственик. Поискай своя и го сложи в Claude по стъпките, които ще получиш.
          </p>
        ) : (
          <>
            {reveal ? (
              <ClaudeLinkReveal url={reveal.url} label={reveal.label} onClose={() => setReveal(null)} />
            ) : (
              <form onSubmit={create} className="space-y-3 rounded-md border border-line bg-surface/40 p-4">
                <div className="text-sm font-medium text-cream">Нова връзка</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="claude-member">За кого</Label>
                    <select
                      id="claude-member"
                      value={userId}
                      onChange={(e) => pickMember(e.target.value)}
                      className="flex h-10 w-full min-w-0 cursor-pointer truncate rounded-md border border-line bg-ink-2 px-3 text-sm text-cream hover:border-line-strong focus:border-brass focus:outline-none"
                    >
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name}
                          {m.email ? ` (${m.email})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="claude-label">Име на връзката</Label>
                    <Input
                      id="claude-label"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="напр. Ива, лаптоп"
                      maxLength={60}
                      required
                    />
                  </div>
                </div>
                <p className="text-[11px] text-cream-faint">
                  Claude ще работи с правата на избрания човек. Инструментите с AI (снимки, описания, статии)
                  харчат от баланса, както бутоните в таблото.
                </p>
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={busy || !userId || members.length === 0}>
                    {busy ? <Icons.loader className="animate-spin" /> : <Icons.plus />}
                    Създай връзка
                  </Button>
                </div>
              </form>
            )}

            {tokens.length === 0 ? (
              <p className="text-xs text-cream-faint">Още няма връзки.</p>
            ) : (
              <div className="overflow-hidden rounded-md border border-line">
                <Table>
                  <THead>
                    <Tr>
                      <Th>Връзка</Th>
                      <Th className="hidden sm:table-cell">Създадена</Th>
                      <Th className="hidden md:table-cell">Последно ползвана</Th>
                      <Th className="hidden sm:table-cell">Статус</Th>
                      <Th>
                        <span className="sr-only">Действия</span>
                      </Th>
                    </Tr>
                  </THead>
                  <TBody>
                    {tokens.map((t) => (
                      <Tr key={t.id}>
                        <Td>
                          <div className="text-sm text-cream">{t.label}</div>
                          <div className="break-all font-mono text-[11px] text-cream-faint">{t.ownerEmail ?? "без имейл"}</div>
                          <div className="mt-0.5 text-[11px] text-cream-faint sm:hidden">
                            създадена {formatWhen(t.createdAt)}
                          </div>
                          <Badge tone={t.revoked ? "neutral" : "success"} className="mt-1.5 sm:hidden">
                            {t.revoked ? "спряна" : "активна"}
                          </Badge>
                        </Td>
                        <Td className="hidden whitespace-nowrap text-xs text-cream-muted sm:table-cell">
                          {formatWhen(t.createdAt)}
                        </Td>
                        <Td className="hidden whitespace-nowrap text-xs text-cream-muted md:table-cell">
                          {formatWhen(t.lastUsedAt)}
                        </Td>
                        <Td className="hidden sm:table-cell">
                          <Badge tone={t.revoked ? "neutral" : "success"}>{t.revoked ? "спряна" : "активна"}</Badge>
                        </Td>
                        <Td className="text-right">
                          {t.revoked ? null : confirmId === t.id ? (
                            <div className="flex flex-wrap justify-end gap-2">
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={rowBusy === t.id}
                                onClick={() => revoke(t.id)}
                              >
                                {rowBusy === t.id ? <Icons.loader className="animate-spin" /> : null}
                                Да, спри
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                                Отказ
                              </Button>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmId(t.id)}
                              aria-label={`Спри връзката ${t.label}`}
                            >
                              Спри
                            </Button>
                          )}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
