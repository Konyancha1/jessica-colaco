
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@sanity/client";
import { randomUUID } from "node:crypto";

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

function isValidReference(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^JC-[\w-]{20,100}$/.test(value)
  );
}

function parseMetadata(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object"
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  return value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
}

function isPositiveNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(res, "Method not allowed", 405);
  }

  let sanity: ReturnType<typeof createClient> | undefined;
  let documentId = "";
  let generationToken = "";

  async function markForReview() {
    if (!sanity || !documentId || !generationToken) {
      return;
    }

    try {
      const latest = await sanity.getDocument(documentId);

      if (
        latest &&
        latest.generationToken === generationToken
      ) {
        await sanity
          .patch(documentId)
          .ifRevisionId(latest._rev)
          .set({
            status: "generation_review",
            updatedAt: new Date().toISOString(),
          })
          .unset([
            "generationToken",
            "generationLeaseUntil",
          ])
          .commit();
      }
    } catch (error) {
      console.error("Could not mark booking for review:", error);
    }
  }

  try {
    // 1. Load server configuration.
    const projectId = getEnv("SANITY_PROJECT_ID");
    const dataset = getEnv("SANITY_DATASET");
    const sanityToken = getEnv("SANITY_WRITE_TOKEN");
    const paystackSecret = getEnv("PAYSTACK_SECRET_KEY");
    const calendlyToken = getEnv("CALENDLY_TOKEN");
    const eventTypeUri = getEnv("CALENDLY_EVENT_TYPE_URI");

    const bookingCurrency = getEnv("BOOKING_CURRENCY").toUpperCase();

    if (bookingCurrency !== "KES") {
      return fail(
        res,
        "Booking currency configuration must be KES",
        500
      );
    }

    sanity = createClient({
      projectId,
      dataset,
      token: sanityToken,
      apiVersion: "2025-01-01",
      useCdn: false,
    });

    // 2. Validate the payment reference.
    const reference = req.query.reference;

    if (!isValidReference(reference)) {
      return fail(res, "Invalid payment reference", 400);
    }

    documentId = `booking.${reference}`;

    // 3. Verify the transaction directly with Paystack.
    const paymentResponse = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${paystackSecret}`,
        },
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!paymentResponse.ok) {
      console.error(
        "Paystack verification failed:",
        paymentResponse.status
      );

      return fail(res, "Unable to verify payment", 502);
    }

    const paymentResult = await paymentResponse.json();
    const payment = paymentResult.data;

    if (!paymentResult.status || !payment) {
      return fail(res, "Payment verification failed", 402);
    }

    // 4. Read the original USD-to-KES conversion from Paystack metadata.
    const metadata = parseMetadata(payment.metadata);

    if (metadata.product !== "consultation") {
      return fail(res, "Invalid booking transaction", 402);
    }

    const bookingPriceUsd = Number(
      metadata.booking_price_usd
    );

    const exchangeRate = Number(
      metadata.exchange_rate
    );

    const bookingAmountKes = Number(
      metadata.booking_amount_kes
    );

    if (
      !isPositiveNumber(bookingPriceUsd) ||
      !isPositiveNumber(exchangeRate) ||
      !Number.isSafeInteger(bookingAmountKes)
    ) {
      return fail(
        res,
        "Invalid payment conversion metadata",
        402
      );
    }

    // Recalculate using the original exchange rate.
    const calculatedKes = Math.round(
      bookingPriceUsd * exchangeRate
    );

    if (calculatedKes !== bookingAmountKes) {
      return fail(
        res,
        "Payment conversion validation failed",
        402
      );
    }

    // 5. Validate payment status, reference, amount and currency.
    const expectedAmountMinor = bookingAmountKes * 100;

    if (
      payment.status !== "success" ||
      payment.reference !== reference ||
      Number(payment.amount) !== expectedAmountMinor ||
      payment.currency !== bookingCurrency
    ) {
      return fail(res, "Payment not confirmed", 402);
    }

    const customerEmail =
      typeof payment.customer?.email === "string"
        ? payment.customer.email.trim().toLowerCase()
        : "";

    const metadataEmail =
      typeof metadata.customer_email === "string"
        ? metadata.customer_email.trim().toLowerCase()
        : "";

    if (
      !customerEmail ||
      !metadataEmail ||
      customerEmail !== metadataEmail
    ) {
      return fail(
        res,
        "Payment customer validation failed",
        402
      );
    }

    // 6. Create the booking record if it does not exist.
    const now = new Date().toISOString();

    await sanity.createIfNotExists({
      _id: documentId,
      _type: "paidBooking",
      reference,
      status: "pending",
      used: false,
      generationAttempts: 0,
      bookingPriceUsd,
      exchangeRate,
      bookingAmount: bookingAmountKes,
      currency: bookingCurrency,
      customerEmail,
      createdAt: now,
      updatedAt: now,
    });

    let existing = await sanity.getDocument(documentId);

    if (!existing) {
      return fail(res, "Booking record could not be created", 500);
    }

    // Ensure an existing record belongs to this exact transaction.
    if (
      existing.reference !== reference ||
      Number(existing.bookingPriceUsd) !== bookingPriceUsd ||
      Number(existing.exchangeRate) !== exchangeRate ||
      Number(existing.bookingAmount) !== bookingAmountKes ||
      existing.currency !== bookingCurrency ||
      existing.customerEmail !== customerEmail
    ) {
      return fail(
        res,
        "Booking record validation failed",
        409
      );
    }

    // 7. Return existing booking state when applicable.
    if (existing.used || existing.status === "booked") {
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

    if (
      existing.status === "cancelled" ||
      existing.status === "expired"
    ) {
      return fail(
        res,
        "This booking is no longer available. Please contact support.",
        409
      );
    }

    if (existing.status === "generation_review") {
      return fail(
        res,
        "Your payment was received. Please contact support to complete your booking.",
        409
      );
    }

    if (existing.status === "generating") {
      const leaseUntil = Date.parse(
        existing.generationLeaseUntil || ""
      );

      if (
        Number.isFinite(leaseUntil) &&
        leaseUntil > Date.now()
      ) {
        return fail(
          res,
          "Your booking link is being prepared. Please try again shortly.",
          409
        );
      }
    }

    // 8. Atomically claim link generation.
    generationToken = randomUUID();

    const generationAttempts =
      Number(existing.generationAttempts) || 0;

    try {
      const claimed = await sanity
        .patch(documentId)
        .ifRevisionId(existing._rev)
        .set({
          status: "generating",
          generationToken,
          generationLeaseUntil: new Date(
            Date.now() + 2 * 60 * 1000
          ).toISOString(),
          generationAttempts: generationAttempts + 1,
          updatedAt: new Date().toISOString(),
        })
        .commit();

      existing = claimed;
    } catch {
      return fail(
        res,
        "Booking is already being processed. Please try again shortly.",
        409
      );
    }

    // 9. Generate a one-time Calendly scheduling link.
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
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!calendlyResponse.ok) {
      console.error(
        "Calendly API error:",
        calendlyResponse.status,
        await calendlyResponse.text()
      );

      await markForReview();

      return fail(
        res,
        "Payment received, but booking link generation failed. Please contact support.",
        502
      );
    }

    const calendlyResult = await calendlyResponse.json();
    const bookingUrl = calendlyResult.resource?.booking_url;

    if (typeof bookingUrl !== "string") {
      await markForReview();

      return fail(
        res,
        "Calendly did not return a booking URL",
        502
      );
    }

    // 10. Validate the Calendly URL.
    let parsedUrl: URL;

    try {
      parsedUrl = new URL(bookingUrl);

      if (
        parsedUrl.protocol !== "https:" ||
        parsedUrl.hostname !== "calendly.com"
      ) {
        throw new Error("Unexpected Calendly hostname");
      }
    } catch {
      await markForReview();

      return fail(
        res,
        "Calendly returned an invalid booking URL",
        502
      );
    }

    // Attach the payment reference for webhook correlation.
    parsedUrl.searchParams.set("utm_source", "jessicacolaco");
    parsedUrl.searchParams.set("utm_medium", "paid_booking");
    parsedUrl.searchParams.set("utm_content", reference);

    // 11. Persist the generated link only if we still own the claim.
    const latest = await sanity.getDocument(documentId);

    if (
      !latest ||
      latest.status !== "generating" ||
      latest.generationToken !== generationToken
    ) {
      await markForReview();

      return fail(
        res,
        "Booking link could not be safely saved. Please contact support.",
        409
      );
    }

    const saved = await sanity
      .patch(documentId)
      .ifRevisionId(latest._rev)
      .set({
        url: parsedUrl.toString(),
        status: "link_generated",
        used: false,
        customerEmail,
        updatedAt: new Date().toISOString(),
      })
      .unset([
        "generationToken",
        "generationLeaseUntil",
      ])
      .commit();

    return res.status(200).json({
      used: false,
      url: saved.url,
    });

  } catch (error) {
    console.error("Booking API error:", error);

    await markForReview();

    return fail(
      res,
      "An unexpected error occurred while processing your booking.",
      500
    );
  }
}
