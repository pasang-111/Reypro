"use client";

import { useEffect, useState } from "react";
import { OfficeShell } from "@/components/office/OfficeShell";
import { apiFetch, mediaUrl } from "@/lib/api";
import type { Brand } from "@/lib/types";
import { Button, Card, EmptyState, Input, Modal } from "@/components/ui/primitives";

type BrandForm = {
  name: string;
  slug: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  logo_url: string;
  dark_logo_url: string;
  support_email: string;
  website_url: string;
  abn_or_license: string;
};

const DEFAULT_FORM: BrandForm = {
  name: "",
  slug: "",
  primary_color: "#0F172A",
  secondary_color: "#C9A227",
  accent_color: "#64748B",
  logo_url: "",
  dark_logo_url: "",
  support_email: "",
  website_url: "",
  abn_or_license: "",
};

type BrandRow = Brand & {
  project_count?: number;
  support_email?: string;
  website_url?: string;
  dark_logo_url?: string;
  abn_or_license?: string;
};

function logoSrc(b: BrandRow) {
  const u = b.logo_url || "";
  if (!u) return "";
  return mediaUrl(u) || u;
}

export default function AdminBrandsPage() {
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<BrandForm>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function load() {
    apiFetch<BrandRow[] | { results: BrandRow[] }>("/api/supervisor/brands/")
      .then((d) => setBrands(Array.isArray(d) ? d : d.results || []))
      .catch(() => setBrands([]));
  }

  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setError("");
    setOpen(true);
  }

  function openEdit(b: BrandRow) {
    setEditingId(b.id);
    setForm({
      name: b.name || "",
      slug: b.slug || "",
      primary_color: b.primary_color || "#0F172A",
      secondary_color: b.secondary_color || "#C9A227",
      accent_color: b.accent_color || "#64748B",
      logo_url: b.logo_url || "",
      dark_logo_url: b.dark_logo_url || "",
      support_email: b.support_email || "",
      website_url: b.website_url || "",
      abn_or_license: b.abn_or_license || "",
    });
    setError("");
    setOpen(true);
  }

  async function save() {
    if (!form.name.trim()) {
      setError("Name is required");
      return;
    }
    setSaving(true);
    setError("");
    const payload = {
      name: form.name.trim(),
      slug: (form.slug || form.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      primary_color: form.primary_color || "#0F172A",
      secondary_color: form.secondary_color || "#C9A227",
      accent_color: form.accent_color || "#64748B",
      logo_url: form.logo_url.trim(),
      dark_logo_url: form.dark_logo_url.trim(),
      support_email: form.support_email.trim(),
      website_url: form.website_url.trim(),
      abn_or_license: form.abn_or_license.trim(),
    };
    try {
      if (editingId) {
        await apiFetch(`/api/supervisor/brands/${editingId}/`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch("/api/supervisor/brands/", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setOpen(false);
      setForm(DEFAULT_FORM);
      setEditingId(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save brand");
    } finally {
      setSaving(false);
    }
  }

  return (
    <OfficeShell
      title="Brands"
      subtitle="Logo, colours, support email — used in the portal and every branded email"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-[var(--rc-muted)]">
          Paste a public logo URL (CDN, Drive share link, or Render media). Support email becomes
          the Reply-To on transactional mail for that brand. SMTP is configured once on the server
          (GSuite / Google Workspace).
        </p>
        <Button onClick={openCreate}>+ New brand</Button>
      </div>

      {brands.length === 0 ? (
        <EmptyState
          title="No brands"
          description="Create a brand here or run python manage.py seed_demo"
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {brands.map((b) => {
            const src = logoSrc(b);
            return (
              <Card key={b.id}>
                <div className="flex items-center gap-3">
                  {src ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={src}
                      alt={b.name}
                      className="h-12 w-12 rounded-xl border border-white/10 object-contain bg-white/5 p-1"
                    />
                  ) : (
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 text-xs font-bold text-white"
                      style={{ background: b.primary_color || "#0F172A" }}
                    >
                      {(b.name || "?").slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{b.name}</div>
                    <div className="truncate text-xs text-[var(--rc-muted)]">{b.slug}</div>
                    {b.support_email ? (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--rc-muted)]">
                        {b.support_email}
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[11px] text-amber-600/90">No support email</div>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <span
                    className="h-6 w-6 rounded-full border border-white/15"
                    style={{ background: b.primary_color }}
                    title={`Primary ${b.primary_color}`}
                  />
                  <span
                    className="h-6 w-6 rounded-full border border-white/15"
                    style={{ background: b.secondary_color }}
                    title={`Secondary ${b.secondary_color}`}
                  />
                  <span
                    className="h-6 w-6 rounded-full border border-white/15"
                    style={{ background: b.accent_color || "#64748B" }}
                    title={`Accent ${b.accent_color}`}
                  />
                  <span className="ml-auto text-[11px] text-[var(--rc-muted)]">
                    {b.project_count ?? 0} projects
                  </span>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button variant="outline" className="text-xs" onClick={() => openEdit(b)}>
                    Edit logo & email
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editingId ? "Edit brand" : "New brand"}
      >
        <div className="space-y-4">
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">Name</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Rey Homes"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">Slug</label>
              <Input
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                placeholder="reyhomes"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">
              Logo URL (paste public link)
            </label>
            <Input
              value={form.logo_url}
              onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
              placeholder="https://…/logo.png"
            />
            <p className="mt-1 text-[11px] text-[var(--rc-muted)]">
              Use a direct image URL (PNG/SVG). Appears in the portal and branded emails.
            </p>
            {form.logo_url ? (
              <div className="mt-2 flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={form.logo_url}
                  alt="Logo preview"
                  className="h-14 max-w-[180px] object-contain"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.opacity = "0.3";
                  }}
                />
                <span className="text-xs text-[var(--rc-muted)]">Preview</span>
              </div>
            ) : null}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">
              Dark logo URL (optional)
            </label>
            <Input
              value={form.dark_logo_url}
              onChange={(e) => setForm({ ...form, dark_logo_url: e.target.value })}
              placeholder="https://…/logo-dark.png"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">
                Support / brand email (Reply-To)
              </label>
              <Input
                type="email"
                value={form.support_email}
                onChange={(e) => setForm({ ...form, support_email: e.target.value })}
                placeholder="hello@reyhomes.com.au"
              />
              <p className="mt-1 text-[11px] text-[var(--rc-muted)]">
                Client replies go here. From-address still uses GSuite SMTP mailbox.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">
                Website
              </label>
              <Input
                value={form.website_url}
                onChange={(e) => setForm({ ...form, website_url: e.target.value })}
                placeholder="https://reyhomes.com.au"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">
              ABN / licence
            </label>
            <Input
              value={form.abn_or_license}
              onChange={(e) => setForm({ ...form, abn_or_license: e.target.value })}
              placeholder="ABN 12 345 678 901"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            {(
              [
                ["primary_color", "Primary"],
                ["secondary_color", "Secondary"],
                ["accent_color", "Accent"],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="mb-1 block text-xs font-semibold text-[var(--rc-muted)]">
                  {label}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={form[key]}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    className="h-10 w-12 cursor-pointer rounded-lg border border-white/15 bg-transparent p-0.5"
                    title={label}
                  />
                  <Input
                    value={form[key]}
                    onChange={(e) => {
                      let v = e.target.value.trim();
                      if (v && !v.startsWith("#")) v = `#${v}`;
                      setForm({ ...form, [key]: v.slice(0, 7) });
                    }}
                    placeholder="#000000"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? "Saving…" : editingId ? "Save changes" : "Create brand"}
            </Button>
          </div>
        </div>
      </Modal>
    </OfficeShell>
  );
}
