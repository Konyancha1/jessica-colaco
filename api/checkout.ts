export async function POST(request: Request) {
  const { email } = await request.json().catch(() => ({}));
  if (typeof email !== "string" || !email.includes("@")) {
    return Response.json({ error: "Enter a valid email" }, { status: 400 });
  }

  const res = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
    // The price is set on the server so the browser can't change it
    body: JSON.stringify({
      email,
      amount: Math.round(Number(process.env.BOOKING_AMOUNT) * 100),
      currency: process.env.BOOKING_CURRENCY,
      callback_url: new URL("/schedule", request.url).toString(),
      metadata: { product: "consultation" },
    }),
  });
  const json = await res.json();

  if (!res.ok || !json.status) {
    console.error("Paystack initialize failed:", json.message);
    return Response.json({ error: "Could not start payment" }, { status: 502 });
  }
  return Response.json({ url: json.data.authorization_url });
}