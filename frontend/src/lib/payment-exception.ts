/**
 * The server blocks Commencement Letter while upgrades are unpaid. When it says this
 * user may allow an exception, ask for the reason. Returns "" to leave the block in place.
 */
export function askPaymentException(message: string): string {
  if (!message.startsWith("Payment outstanding") || !message.includes("You can allow an exception")) return "";
  return window.prompt(`${message}\n\nReason for the exception (saved in the audit log):`)?.trim() || "";
}
