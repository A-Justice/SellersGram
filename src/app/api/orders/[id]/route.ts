import { NextResponse } from "next/server";
import { adminReady } from "@/lib/server/firebase-admin";
import { getOrderForUser } from "@/lib/server/orders";
import { requireUser } from "@/lib/server/require-user";

export const runtime = "nodejs";

type Props = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Props) {
  try {
    if (!adminReady()) {
      return NextResponse.json({ error: "Server storage is not configured." }, { status: 501 });
    }
    const user = await requireUser(request);
    const { id } = await params;
    const order = await getOrderForUser(id, user.uid);
    if (!order) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }
    return NextResponse.json({ order });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load order.";
    const status = message === "Not signed in" ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
