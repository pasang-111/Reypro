"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";

/** Office only: let one line use a finish other than the client's confirmed colour. */
export function ColourException<T>({ url, options, reason: current, onDone }: {
  url: string;
  options: { id: number; name: string }[];
  reason?: string;
  onDone: (data: T) => void;
}) {
  const [finish, setFinish] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = "w-full rounded border border-stone-300 bg-white px-2 py-1.5 text-sm text-stone-900";

  async function save() {
    setBusy(true);
    setError("");
    try {
      onDone(await apiFetch<T>(url, { method: "POST", body: JSON.stringify({ colour_finish_id: finish, reason }) }));
    } catch (e: any) {
      setError(e?.message || "Not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="text-xs text-stone-600">
      <summary className="cursor-pointer underline">{current ? `Colour exception: ${current}` : "Colour exception"}</summary>
      <div className="mt-2 space-y-2">
        <select aria-label="Exception colour" className={box} value={finish} onChange={(e) => setFinish(e.target.value)}>
          <option value="">Choose a colour</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <input aria-label="Reason" placeholder="Reason (required)" className={box} value={reason}
          onChange={(e) => setReason(e.target.value)} />
        <button type="button" className="rounded border border-stone-400 px-3 py-1 disabled:opacity-50"
          disabled={busy || !finish || !reason.trim()} onClick={save}>
          {busy ? "Saving…" : "Allow exception"}
        </button>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
      </div>
    </details>
  );
}
