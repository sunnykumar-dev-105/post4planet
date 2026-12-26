import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import Markdown from "react-markdown";
import { Send } from "lucide-react";
import { api } from "../lib/api";
import { Button, Drawer, Input, Select } from "./ui";

type Msg = { role: "user" | "assistant"; text: string; citations?: any[]; mode?: string };
const SUGGESTIONS = ["Why was this plan selected?", "Explain unusual readings", "Which protected services are failing?", "How do I record a bill?", "What should we investigate next?"];

export function Assistant({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [lang, setLang] = useState("en");
  const [busy, setBusy] = useState(false);
  const { data: status } = useQuery({ queryKey: ["assistant-status"], queryFn: () => api<any>("/assistant/status/"), enabled: open });

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setMsgs((m) => [...m, { role: "user", text: question }]);
    setQ("");
    setBusy(true);
    try {
      const r = await api<any>("/assistant/ask/", { body: { question, language: lang } });
      setMsgs((m) => [...m, { role: "assistant", text: r.answer, citations: r.citations, mode: r.mode }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", text: (e as Error).message }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Assistant">
      <p className="text-[12.5px] text-muted mb-3 rounded-xl bg-[var(--surface-2)] p-3">
        {status?.message ?? "Answers come only from records you are allowed to see."} It cannot approve budgets, change verified records or control equipment.
      </p>
      <div className="space-y-3 mb-4 min-h-[120px]">
        {msgs.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => <button key={s} onClick={() => ask(s)} className="rounded-full border border-line px-3 py-1.5 text-[13px] hover:bg-[var(--surface-2)]">{s}</button>)}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-8 rounded-2xl bg-navy-800 text-white px-3 py-2 text-sm" : "mr-4 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm prose-calm"}>
            {m.role === "assistant" ? <Markdown>{m.text}</Markdown> : m.text}
            {m.citations && m.citations.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {m.citations.map((c: any) => <Link key={`${c.type}-${c.id}`} to={c.link} onClick={() => onOpenChange(false)} className="rounded-md border border-line bg-surface px-2 py-0.5 text-[11.5px] hover:border-navy-400">{c.type}: {c.label}</Link>)}
              </div>
            )}
            {m.mode && <div className="mt-1 text-[11px] text-muted">Source: {m.mode === "grounded-rules" ? "deterministic, from your records" : m.mode}</div>}
          </div>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2 sticky bottom-0 bg-surface pt-2">
        <Select value={lang} onChange={(e) => setLang(e.target.value)} className="w-20" aria-label="Language"><option value="en">EN</option><option value="hi">हिं</option></Select>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about your institution…" aria-label="Question" />
        <Button variant="primary" loading={busy} icon={<Send size={15} />} aria-label="Send" />
      </form>
    </Drawer>
  );
}
