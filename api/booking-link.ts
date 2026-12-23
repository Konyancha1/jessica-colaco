import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@sanity/client";

function fail(
  res: VercelResponse,
  message: string,
  status: number
) {
  return res.status(status).json({ error: message });
}

function getEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }

  return value;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(res, "Method not allowed", 405);
  }

  try {
    // 1. Validate environment configuration
    const projectId = getEnv("SANITY_PROJECT_ID");
    const dataset = getEnv("SANITY_DATASET");
    const sanityToken = getEnv("SANITY_WRITE_TOKEN");
    const paystackSecret = getEnv("PAYSTACK_SECRET_KEY");
    const calendlyToken = getEnv("CALENDLY_TOKEN");
    const eventTypeUri = getEnv("CALENDLY_EVENT_TYPE_URI");

    const bookingAmount = Number(getEnv("BOOKING_AMOUNT"));
    const bookingCurrency = getEnv("BOOKING_CURRENCY").toUpperCase();

    if (!Number.isFinite(bookingAmount) || bookingAmount <= 0) {
      return fail(res, "Invalid booking amount configuration", 500);
    }

    const sanity = createClient({
      projectId,
      dataset,
      token: sanityToken,
      apiVersion: "2025-01-01",
      useCdn: false,
    });

    // 2. Validate payment reference
    const reference = req.query.reference;

    if (
      typeof reference !== "string" ||
      !/^[\w-]+$/.test(reference)
    ) {
      return fail(res, "Invalid payment reference", 400);
    }

    // 3. Verify payment directly with Paystack
    const paymentResponse = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: {
          Authorization: `Bearer ${paystackSecret}`,
        },
      }
    );

    if (!paymentResponse.ok) {
      console.error("Paystack verification failed:", paymentResponse.status);
      return fail(res, "Unable to verify payment", 502);
    }

    const paymentResult = await paymentResponse.json();
    const payment = paymentResult.data;

    if (!paymentResult.status || !payment) {
      return fail(res, "Payment verification failed", 402);
    }

    // 4. Validate the transaction
    let metadata = payment.metadata;

    if (typeof metadata === "string") {
      try {
        metadata = JSON.parse(metadata || "{}");
      } catch {
        metadata = {};
      }
    }

    const expectedAmount = Math.round(bookingAmount * 100);

    if (
      payment.status !== "success" ||
      payment.reference !== reference ||
      Number(payment.amount) !== expectedAmount ||
      payment.currency !== bookingCurrency ||
      metadata?.product !== "consultation"
    ) {
      return fail(res, "Payment not confirmed", 402);
    }

    // 5. Find existing booking record
    const documentId = `booking.${reference}`;

    const existing = await sanity.getDocument(documentId);

    if (existing) {
      if (existing.used) {
        return res.status(200).json({
          used: true,
          url: null,
        });
      }

      if (existing.url) {
        return res.status(200).json({
          used: false,
          url: existing.url,
        });
      }
    }

    // 6. Generate a single-use Calendly scheduling link
    const calendlyResponse = await fetch(
      "https://api.calendly.com/scheduling_links",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${calendlyToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          max_event_count: 1,
          owner: eventTypeUri,
          owner_type: "EventType",
        }),
      }
    );

    if (!calendlyResponse.ok) {
      console.error(
        "Calendly API error:",
        await calendlyResponse.text()
      );

      return fail(
        res,
        "Payment received, but booking link generation failed. Please contact support.",
        502
      );
    }

    const calendlyResult = await calendlyResponse.json();

    console.log("Calendly response:", JSON.stringify(calendlyResult, null, 2));

    const bookingUrl = calendlyResult.resource?.booking_url;

    if (!bookingUrl) {
      console.error("Missing Calendly booking URL");
      return fail(res, "Calendly did not return a booking URL", 502);
    }

    try {
      const parsedUrl = new URL(bookingUrl);

      if (
        parsedUrl.protocol !== "https:" ||
        parsedUrl.hostname !== "calendly.com"
      ) {
        throw new Error("Unexpected Calendly hostname");
      }
    } catch {
      console.error("Invalid Calendly URL:", bookingUrl);
      return fail(res, "Calendly returned an invalid booking URL", 502);
    }

    // 7. Store the booking link in Sanity
    await sanity.createIfNotExists({
      _id: documentId,
      _type: "paidBooking",
      url: bookingUrl,
      used: false,
      reference,
      createdAt: new Date().toISOString(),
    });

    // Always return the persisted record
    const saved = await sanity.getDocument(documentId);

    if (!saved?.url) {
      return fail(res, "Unable to retrieve booking link", 500);
    }

    return res.status(200).json({
      used: Boolean(saved.used),
      url: saved.url,
    });

  } catch (error) {
    console.error("Booking API error:", error);

    return fail(
      res,
      "An unexpected error occurred while processing your booking.",
      500
    );
  }
}
