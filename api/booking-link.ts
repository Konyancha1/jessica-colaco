import { createClient } from "@sanity/client";

const sanity = createClient({
  projectId: process.env.SANITY_PROJECT_ID,
  dataset: process.env.SANITY_DATASET,
  token: process.env.SANITY_WRITE_TOKEN,
  apiVersion: "2025-01-01",
  useCdn: false,
});

const fail = (error: string, status: number) =>
  Response.json({ error }, { status });

export async function GET(request: Request) {
  const reference = new URL(request.url).searchParams.get("reference");
  if (!reference || !/^[\w-]+$/.test(reference)) return fail("Invalid reference", 400);

  // 1. Confirm the payment with Paystack
  const res = await fetch(
    `https://api.paystack.co/transaction/verify/${reference}`,
    { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } },
  );
  const { data } = await res.json();
  const expected = Math.round(Number(process.env.BOOKING_AMOUNT) * 100);
  const metadata =
    typeof data?.metadata === "string" ? JSON.parse(data.metadata || "{}") : data?.metadata;

  if (
    data?.status !== "success" ||
    data.amount < expected ||
    data.currency !== process.env.BOOKING_CURRENCY ||
    metadata?.product !== "consultation"
  ) {
    return fail("Payment not confirmed", 402);
  }

  // 2. One payment = one link. The "." in the ID keeps the record private.
  const id = `booking.${reference}`;
  const existing = await sanity.getDocument(id);
  if (existing) return Response.json({ url: existing.url, used: existing.used });

  const calendly = await fetch("https://api.calendly.com/scheduling_links", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.CALENDLY_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      max_event_count: 1,
      owner: process.env.CALENDLY_EVENT_TYPE_URI,
      owner_type: "EventType",
    }),
  });
  if (!calendly.ok) {
    console.error("Calendly failed:", await calendly.text());
    return fail("Payment received, but the link failed. Please refresh.", 502);
  }
  const { resource } = await calendly.json();

  await sanity.createIfNotExists({
    _id: id,
    _type: "paidBooking",
    url: resource.booking_url,
  });
  const saved = await sanity.getDocument(id);
  return Response.json({ url: saved?.url });
}

export async function POST(request: Request) {
  const reference = new URL(request.url).searchParams.get("reference");
  if (!reference || !/^[\w-]+$/.test(reference)) return fail("Invalid reference", 400);
  await sanity.patch(`booking.${reference}`).set({ used: true }).commit();
  return Response.json({ ok: true });
}