import { adminDb } from "@/lib/server/firebase-admin";

/** Server-side notification write (Admin SDK). */
export async function notifyUserAdmin(input: {
  userId: string;
  title: string;
  body: string;
  href: string;
  type?: "message" | "listing" | "system";
}) {
  if (!input.userId) return;
  await adminDb().collection("notifications").add({
    userId: input.userId,
    title: input.title,
    body: input.body,
    href: input.href,
    type: input.type || "system",
    read: false,
    createdAt: new Date().toISOString(),
  });
}
