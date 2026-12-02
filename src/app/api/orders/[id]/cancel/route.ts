import { NextResponse } from "next/server";
import { adminReady } from "@/lib/server/firebase-admin";
import { cancelHeldOrder } from "@/lib/server/orders";
import { isPaystackConfigured } from "@/lib/server/paystack";
import { requireUser } from "@/lib/server/require-user";

export const runtime = "nodejs";

type Props = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Props) {
  try {
    if (!isPaystackConfigured()) {
      return NextResponse.json({ error: "Paystack is not configured." }, { status: 501 });
    }
    if (!adminReady()) {
      return NextResponse.json({ error: "Server storage is not configured." }, { status: 501 });
    }

    const user = await requireUser(request);
    const { id } = await params;
    const order = await cancelHeldOrder({ orderId: id, buyerId: user.uid });
    return NextResponse.json({ ok: true, order });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Cancel failed.";
    const status =
      message === "Not signed in"
        ? 401
        : typeof (error as { status?: number }).status === "number"
          ? (error as { status: number }).status
          : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
