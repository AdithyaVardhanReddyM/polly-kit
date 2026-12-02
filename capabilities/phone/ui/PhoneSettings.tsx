import { type FormEvent, useEffect, useState } from "react";
import type { SetupStatus } from "../src/adapter.ts";
import { type CapApi, s, send } from "./shared.ts";

const KEY_LABELS: Record<string, string> = {
  ELEVENLABS_API_KEY: "ElevenLabs API key",
  TWILIO_ACCOUNT_SID: "Twilio Account SID",
  TWILIO_AUTH_TOKEN: "Twilio Auth Token",
};

/** Saves keys through the shell's settings API (`PUT /api/settings { keys }`). */
async function defaultSaveKeys(api: CapApi, keys: Record<string, string>): Promise<void> {
  // shortcut: CapApi only reaches /cap/phone; "../../api/settings" resolves to /api/settings with the
  // same auth. Upgrade when the shell passes a settings client to capability Settings sections.
  const res = await api.fetch("/../../api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys }) });
  if (!res.ok) throw new Error(`Could not save the keys (${res.status}).`);
}

/** Phone's Settings section: the three keys, the from-number, your own number and the name it calls for. */
export function PhoneSettings({ api, saveKeys }: { api: CapApi; saveKeys?: (keys: Record<string, string>) => Promise<void> }) {
  const [setup, setSetup] = useState<SetupStatus>();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ fromNumber: "", myNumber: "", callerName: "" });
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  const load = () =>
    send<SetupStatus>(api, "/setup").then(
      (st) => {
        setSetup(st);
        setForm({ fromNumber: st.provider === "standin" ? "" : st.fromNumber, myNumber: st.myNumber, callerName: st.callerName });
      },
      (err: Error) => setError(err.message),
    );
  useEffect(() => void load(), [api]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    setSaved(false);
    try {
      const typed = Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim()));
      if (Object.keys(typed).length) await (saveKeys ?? ((k) => defaultSaveKeys(api, k)))(typed);
      setSetup(await send<SetupStatus>(api, "/setup", form));
      setKeys({});
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!setup) return error ? <p style={s.error} role="alert">{error}</p> : null;
  return (
    <form style={{ fontFamily: "var(--pk-font)", color: "var(--pk-text)", display: "grid", gap: 10 }} onSubmit={save}>
      {setup.provider === "standin" && <p style={s.note}>Stand-in: calls are scripted and no call leaves this computer.</p>}
      {setup.provider !== "standin" && setup.problem && <p style={s.error} role="alert">{setup.problem}</p>}
      <p style={s.muted}>ElevenLabs carries the call over your Twilio number; Twilio hangs up and hands calls over. Both bill your own accounts.</p>
      {setup.keys.map((k) => (
        <label key={k.name} style={s.label}>
          {KEY_LABELS[k.name] ?? k.name}
          <input
            style={s.input}
            type="password"
            autoComplete="off"
            placeholder={k.hasKey ? "Saved. Type to replace." : ""}
            value={keys[k.name] ?? ""}
            onChange={(e) => setKeys({ ...keys, [k.name]: e.target.value })}
          />
        </label>
      ))}
      <label style={s.label}>
        Twilio number calls come from
        <input style={s.input} placeholder="+1 415 555 0100" value={form.fromNumber} onChange={(e) => setForm({ ...form, fromNumber: e.target.value })} />
      </label>
      <label style={s.label}>
        Your own phone, for Take over
        <input style={s.input} value={form.myNumber} onChange={(e) => setForm({ ...form, myNumber: e.target.value })} />
      </label>
      <label style={s.label}>
        Name the assistant calls for
        <input style={s.input} maxLength={60} value={form.callerName} onChange={(e) => setForm({ ...form, callerName: e.target.value })} />
      </label>
      {error && <p style={s.error} role="alert">{error}</p>}
      <div style={s.row}>
        <button style={s.primary} type="submit">Save</button>
        {saved && <span style={s.muted}>Saved. New keys apply when the app restarts the phone capability.</span>}
      </div>
    </form>
  );
}
