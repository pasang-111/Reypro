"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/** "How this page works" for every portal page. Edit the text here. */
type Guide = { steps: string[]; note?: string };

// First match wins, so keep longer paths above shorter ones.
const GUIDES: [string, Guide][] = [
  ["/client/colours", { steps: ["Pick one finish for each colour group.", "Check the price for your package, then confirm."], note: "A colour upgrade is charged once per colour group, not per item." }],
  ["/client/marketplace", { steps: ["Choose products and the room each one is for.", "Green is included, orange costs extra, grey is not available.", "Open your cart and submit when you are finished."], note: "Items must match your confirmed colour. Ask the office if you need an exception." }],
  ["/client/selections", { steps: ["Review what you have chosen.", "Change anything still open, then submit."] }],
  ["/client/variations", { steps: ["Wait for the office to price your selections.", "Check every item and the total.", "Type your full name and sign."], note: "Signing is your approval of the variation and raises your invoice." }],
  ["/client/payments", { steps: ["Open an invoice to check it or download the PDF.", "Pay using the details on the invoice, with the invoice number as reference."], note: "A payment shows here after the office records it." }],
  ["/client/contributions", { steps: ["View or add your contributions.", "Contact the office if something looks wrong."] }],
  ["/client", { steps: ["Check what is outstanding and any deadline.", "Choose colours first, then products, then sign."] }],
  ["/admin/pricing", { steps: ["Choose a project.", "Price every line including GST (0 means included).", "Approve and submit to the client to sign."], note: "A colour exception is for one item. To change an approved colour, send a colour change for the client to sign." }],
  ["/admin/invoices", { steps: ["Invoices are raised when the client signs.", "Record each payment with its method and reference."], note: "To change a signed price, void the invoice first." }],
  ["/admin/products", { steps: ["Add the product, category, photos and colours.", "Set Included, Upgrade or Not available for each package.", "Save."], note: "A new colour with no price in the Price Matrix is free to the client. Check its price." }],
  ["/admin/matrix", { steps: ["Choose a package.", "Set each product and colour, with prices including GST."] }],
  ["/admin/colours", { steps: ["Create a colour group and link its categories.", "Add finishes and set their one-off prices per package."], note: "The matching rule only applies to categories linked to a group." }],
  ["/admin/approvals", { steps: ["Open the project's waiting stage.", "Approve, send back, or advance with a reason."], note: "Commencement Letter is blocked while upgrade money is outstanding." }],
  ["/admin/contracts", { steps: ["Choose the project and its inclusion package.", "Activate the contract so the client can select."] }],
  ["/admin/packages", { steps: ["Set up each inclusion package.", "Prices for each product are set in the Price Matrix."] }],
  ["/admin/categories", { steps: ["Add, rename or reorder categories.", "Link colour categories in Colour management."] }],
  ["/admin/suppliers", { steps: ["Keep supplier contact and ordering details current."] }],
  ["/admin/clients", { steps: ["Add the client, then their project.", "Open a client to see their details."] }],
  ["/admin/projects", { steps: ["Open a project to see its stage, team and documents."] }],
  ["/admin/users", { steps: ["Create accounts and give each person the lowest role they need."] }],
  ["/admin/settings", { steps: ["Set company details and the GST rate before invoicing."] }],
  ["/admin", { steps: ["Start with items waiting for approval, signature or payment."] }],
  ["/supervisor", { steps: ["Open a project to see approved selections and its stage.", "Add site logs and confirm progress."], note: "Build only from approved and signed selections." }],
];

const DISCLAIMER =
  "Prices shown include GST unless stated. Images and colour swatches are indicative and may differ from the " +
  "delivered product. Selections are not final until approved and signed. This guidance is general and does not " +
  "replace your building contract.";

export function PageGuide() {
  const path = usePathname() || "";
  const [open, setOpen] = useState(true);
  const match = GUIDES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));

  useEffect(() => {
    try {
      setOpen(localStorage.getItem("rp:guide") !== "closed");
    } catch {
      /* storage unavailable */
    }
  }, []);

  if (!match) return null;
  const { steps, note } = match[1];

  function toggle() {
    setOpen((was) => {
      try {
        localStorage.setItem("rp:guide", was ? "closed" : "open");
      } catch {
        /* storage unavailable */
      }
      return !was;
    });
  }

  return (
    <aside aria-label="Page guide" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-stone-800">
      <button type="button" aria-expanded={open} onClick={toggle} className="font-semibold">
        {open ? "▾" : "▸"} How this page works
      </button>
      {open && (
        <>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
          {note && <p className="mt-2"><strong>Note:</strong> {note}</p>}
          <p className="mt-2 text-xs text-stone-600"><strong>Disclaimer:</strong> {DISCLAIMER}</p>
        </>
      )}
    </aside>
  );
}
