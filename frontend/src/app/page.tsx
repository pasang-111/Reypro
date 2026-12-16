import { redirect } from "next/navigation";

/** The site root is the sign-in page. The client dashboard lives at /client. */
export default function RootPage() {
  redirect("/login");
}
