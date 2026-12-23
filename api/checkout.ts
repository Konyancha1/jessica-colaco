
import type { VercelRequest, VercelResponse } from "@vercel/node";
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

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return fail(res, "Method not allowed", 405);
  }

  try {
    const secret = getEnv("PAYSTACK_SECRET_KEY");
    const appUrl = getEnv("APP_URL");
    const currency = getEnv("BOOKING_CURRENCY").toUpperCase();

    const bookingAmount = Number(getEnv("BOOKING_AMOUNT"));

    if (
      !Number.isFinite(bookingAmount) ||
      bookingAmount <= 0
    ) {
      return fail(res, "Invalid booking amount configuration", 500);
    }

    if (!/^[A-Z]{3}$/.test(currency)) {
      return fail(res, "Invalid booking currency configuration", 500);
    }

    const baseUrl = new URL(appUrl);

    if (
      baseUrl.protocol !== "https:" &&
      baseUrl.hostname !== "localhost"
    ) {
      return fail(res, "Invalid application URL configuration", 500);
    }

    // Validate request body
    let body = req.body;

    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return fail(res, "Invalid request body", 400);
      }
    }

    const email =
      typeof body?.email === "string"
        ? body.email.trim().toLowerCase()
        : "";

    if (!isValidEmail(email)) {
      return fail(res, "Enter a valid email address", 400);
    }

    const reference = `JC-${randomUUID()}`;

    const amount = Math.round(bookingAmount * 100);

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return fail(res, "Invalid payment amount", 500);
    }

    const callbackUrl = new URL("/schedule", baseUrl).toString();

    const response = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          amount,
          currency,
          reference,
          callback_url: callbackUrl,
          metadata: {
            product: "consultation",
            customer_email: email,
          },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );

    const result = await response.json();

    if (
      !response.ok ||
      !result.status ||
      !result.data?.authorization_url
    ) {
      console.error("Paystack initialization failed:", {
        status: response.status,
        message: result.message,
      });

      return fail(res, "Could not start payment. Please try again.", 502);
    }

    const authorizationUrl = new URL(result.data.authorization_url);

    if (
      authorizationUrl.protocol !== "https:" ||
      authorizationUrl.hostname !== "checkout.paystack.com"
    ) {
      console.error("Unexpected Paystack checkout URL");

      return fail(res, "Invalid payment checkout URL", 502);
    }

    return res.status(200).json({
      url: authorizationUrl.toString(),
      reference,
    });

  } catch (error) {
    console.error("Checkout API error:", error);

    return fail(
      res,
      "Unable to initialize payment at this time.",
      500
    );
  }
}
