import { redirect } from "next/navigation";

/** Window selection is part of SOF — not a separate step. */
export default function WindowsMarketplaceRedirect() {
  redirect("/client/marketplace/sof");
}
