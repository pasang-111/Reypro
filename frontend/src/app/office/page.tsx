import { redirect } from "next/navigation";

/** Office is merged into Admin UI — single staff shell. Server-side redirect: no client hop. */
export default function OfficeRedirectPage() {
  redirect("/admin");
}
