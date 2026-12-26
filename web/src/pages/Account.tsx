import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { clearSynced } from "../lib/offline";
import { Button, Card, Field, Input, Modal, PageHeader, Select, useToast } from "../components/ui";

export default function Account() {
  const { me, setMe, logout } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [profile, setProfile] = useState({ display_name: me?.display_name ?? "", preferred_language: me?.preferred_language ?? "en" });
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const [del, setDel] = useState(false);
  const [delPw, setDelPw] = useState("");
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<any>, ok: string) => {
    setErr("");
    try {
      await fn();
      toast(ok);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="Account & privacy" />
      <Card title="Profile">
        <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => setMe(await api("/auth/me/", { method: "PATCH", body: profile })), "Profile saved"); }}>
          <Field label="Name" id="pn"><Input id="pn" value={profile.display_name} onChange={(e) => setProfile({ ...profile, display_name: e.target.value })} /></Field>
          <Field label="Language" id="pl"><Select id="pl" value={profile.preferred_language} onChange={(e) => setProfile({ ...profile, preferred_language: e.target.value })}><option value="en">English</option><option value="hi">हिन्दी (guidance)</option></Select></Field>
          <div><Button variant="primary">Save</Button></div>
        </form>
      </Card>
      <Card title="Password" subtitle="Changing it signs out your mobile devices.">
        <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(() => api("/auth/password/", { body: pw }), "Password changed"); }}>
          <Field label="Current password" id="cp"><Input id="cp" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
          <Field label="New password" id="np"><Input id="np" type="password" autoComplete="new-password" minLength={10} value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
          <div><Button>Change password</Button></div>
        </form>
      </Card>
      <Card title="This device">
        <p className="text-sm text-muted mb-3">Offline drafts are stored only in this browser until they sync.</p>
        <Button onClick={() => run(clearSynced, "Synced items cleared from this device")}>Clear synced items</Button>
      </Card>
      <Card title="Delete my account" subtitle="Your account is anonymised. Institutional records you created stay, attributed to a former member.">
        <Button variant="danger" onClick={() => setDel(true)}>Delete account</Button>
      </Card>
      {err && <p role="alert" className="text-sm text-clay">{err}</p>}
      <Modal open={del} onOpenChange={setDel} title="Delete your account?" description="This cannot be undone.">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/auth/delete-account/", { body: { password: delPw } }); await logout(); nav("/login"); }, "Account deleted"); }}>
          <Field label="Confirm with your password" id="dp"><Input id="dp" type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" onClick={() => setDel(false)}>Cancel</Button><Button variant="danger">Delete</Button></div>
        </form>
      </Modal>
    </div>
  );
}
