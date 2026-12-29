"use client";

import { useEffect, useState } from "react";
import { getApiBase } from "@/lib/api";

/**
 * One success or error message for every action that reaches the server, and for file
 * downloads. It watches fetch, so pages do not have to remember to add their own.
 */
type Note = { id: number; ok: boolean; text: string };

const QUIET = /\/api\/(auth\/refresh|.*notifications)|preview|dry.?run/i;
const DOWNLOAD = /\/(pdf|export|download|template)\b|\.pdf|\.csv/i;
const DONE: Record<string, string> = {
  submit: "Submitted.", approve: "Approved.", client_sign: "Signed.", request_changes: "Sent back for changes.",
  reject: "Rejected.", override: "Stage advanced.", reopen: "Stage reopened.", lock: "Locked.", unlock: "Unlocked.",
};

let listener: ((ok: boolean, text: string) => void) | null = null;
let patched = false;

function successText(url: string, method: string, body: unknown, data: any): string {
  if (typeof data?.message === "string") return data.message;
  if (method === "DELETE") return "Removed.";
  if (typeof body === "string") {
    try {
      const action = JSON.parse(body)?.action;
      if (DONE[action]) return DONE[action];
    } catch {
      /* not JSON */
    }
  }
  if (/\/login\//.test(url)) return "Signed in.";
  if (/\/payments\//.test(url)) return "Payment recorded.";
  if (/\/cart\/add\//.test(url)) return "Added to your selections.";
  if (/\/checkout\//.test(url)) return "Selections submitted.";
  return "Saved.";
}

function errorText(data: any, status: number): string {
  const first = data?.detail || data?.error || data?.errors?.[0]?.detail;
  if (first) return String(first);
  if (data && typeof data === "object") {
    const fields = Object.entries(data).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" ") : String(v)}`);
    if (fields.length) return fields.join(" · ");
  }
  return `Something went wrong (error ${status}). Please try again.`;
}

function patchFetch() {
  if (patched) return;
  patched = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const download = DOWNLOAD.test(url);
    const watched = url.startsWith(`${getApiBase()}/api/`) && (method !== "GET" || download) && !QUIET.test(url);
    if (!watched) return original(input, init);
    try {
      const res = await original(input, init);
      if (res.status === 401 && !/\/login\//.test(url)) return res; // the app refreshes the session itself
      let data: any = null;
      if (res.headers.get("Content-Type")?.includes("json")) data = await res.clone().json().catch(() => null);
      if (!res.ok) listener?.(false, errorText(data, res.status));
      else listener?.(true, download ? "Your download is ready." : successText(url, method, init?.body, data));
      return res;
    } catch (e) {
      listener?.(false, "Cannot reach the server. Check your connection and try again.");
      throw e;
    }
  };
}

export function ActionFeedback() {
  const [notes, setNotes] = useState<Note[]>([]);

  useEffect(() => {
    let next = 0;
    const remove = (id: number) => setNotes((all) => all.filter((n) => n.id !== id));
    listener = (ok, text) => {
      const id = ++next;
      setNotes((all) => [...all.filter((n) => n.text !== text).slice(-2), { id, ok, text }]);
      window.setTimeout(() => remove(id), ok ? 3000 : 9000);
    };
    patchFetch();
    return () => {
      listener = null;
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[100] flex flex-col items-end gap-2">
      {notes.map((n) => (
        <div key={n.id} role={n.ok ? "status" : "alert"}
          className={`pointer-events-auto flex max-w-sm items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${
            n.ok ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-rose-300 bg-rose-50 text-rose-900"}`}>
          <span>{n.text}</span>
          <button type="button" aria-label="Dismiss message" className="font-semibold"
            onClick={() => setNotes((all) => all.filter((x) => x.id !== n.id))}>×</button>
        </div>
      ))}
    </div>
  );
}
