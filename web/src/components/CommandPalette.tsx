import { useEffect, useState } from "react";
import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate } from "react-router-dom";
import { Boxes, ClipboardCheck, FileStack, MapPin, Plus, Scale, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { NAV, allowed } from "./AppShell";

const ICON: Record<string, any> = { site: MapPin, asset: Boxes, evidence: FileStack, project: ClipboardCheck, issue: Wrench, candidate: Scale };

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const nav = useNavigate();
  const { can } = useAuth();

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => api<any[]>(`/search/?q=${encodeURIComponent(q)}`, { signal: ctrl.signal }).then(setResults).catch(() => undefined), 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const go = (to: string) => {
    onOpenChange(false);
    setQ("");
    nav(to);
  };
  const actions = [
    { label: "Capture evidence", to: "/evidence/capture", cap: "evidence.submit" },
    { label: "Report a field issue", to: "/care/new", cap: "care.report" },
    { label: "Run a planning scenario", to: "/decisions", cap: "decisions.model" },
    { label: "Record a meter reading", to: "/environment?add=1", cap: "readings.manage" },
  ].filter((a) => can(a.cap));

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed z-50 left-1/2 top-[12vh] -translate-x-1/2 w-[calc(100vw-24px)] max-w-xl surface overflow-hidden" aria-describedby={undefined}>
          <Dialog.Title className="sr-only">Search and commands</Dialog.Title>
          <Command shouldFilter={false} label="Search and commands" className="text-sm">
            <Command.Input value={q} onValueChange={setQ} autoFocus placeholder="Type to search or jump to a workspace…" className="w-full border-b border-line bg-transparent px-4 h-12 outline-none" />
            <Command.List className="max-h-[60vh] overflow-auto p-2">
              <Command.Empty className="px-3 py-6 text-center text-muted">No matches.</Command.Empty>
              {results.length > 0 && (
                <Command.Group heading="Records" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-muted">
                  {results.map((r) => {
                    const Icon = ICON[r.type] ?? FileStack;
                    return (
                      <Command.Item key={`${r.type}-${r.id}`} value={`${r.type}-${r.id}`} onSelect={() => go(r.link)} className="flex items-center gap-3 rounded-lg px-3 py-2 cursor-pointer data-[selected=true]:bg-[var(--surface-2)]">
                        <Icon size={16} className="text-muted" /> <span className="flex-1 truncate">{r.label}</span> <span className="text-[12px] text-muted">{r.sub}</span>
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              )}
              {!q && (
                <Command.Group heading="Actions" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-muted">
                  {actions.map((a) => (
                    <Command.Item key={a.to} value={a.label} onSelect={() => go(a.to)} className="flex items-center gap-3 rounded-lg px-3 py-2 cursor-pointer data-[selected=true]:bg-[var(--surface-2)]">
                      <Plus size={16} className="text-muted" /> {a.label}
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Workspaces" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-muted">
                {NAV.filter((i) => allowed(i, can) && (!q || i.label.toLowerCase().includes(q.toLowerCase()))).map((i) => (
                  <Command.Item key={i.to} value={i.label} onSelect={() => go(i.to)} className="flex items-center gap-3 rounded-lg px-3 py-2 cursor-pointer data-[selected=true]:bg-[var(--surface-2)]">
                    <i.icon size={16} className="text-muted" /> {i.label}
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
