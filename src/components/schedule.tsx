
import { useEffect, useState } from "react";

export default function Schedule() {
  const [link, setLink] = useState("");
  const [booked, setBooked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    const reference =
      params.get("reference") || params.get("trxref") || "";

    if (!reference) {
      setError("No payment reference was provided.");
      setLoading(false);
      return;
    }

    const api = `/api/booking-link?reference=${encodeURIComponent(reference)}`;

    let active = true;

    // Listen for Calendly booking confirmation
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://calendly.com") return;

      if (e.data?.event !== "calendly.event_scheduled") return;

      if (!active) return;

      setBooked(true);
      setLink("");
    };

    window.addEventListener("message", onMessage);

    // Verify payment and retrieve Calendly link
    async function verifyPayment() {
      try {
        const response = await fetch(api, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
        });

        const contentType = response.headers.get("content-type");

        if (!contentType?.includes("application/json")) {
          throw new Error(
            "The booking service returned an invalid response."
          );
        }

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Unable to verify your payment."
          );
        }

        if (!active) return;

        if (data.used) {
          setBooked(true);
          return;
        }

        if (!data.url) {
          throw new Error("No Calendly booking link was returned.");
        }

        const calendlyUrl = new URL(data.url);

        if (
          calendlyUrl.protocol !== "https:" ||
          !(
            calendlyUrl.hostname === "calendly.com" ||
            calendlyUrl.hostname.endsWith(".calendly.com")
          )
        ) {
          throw new Error("Invalid Calendly booking URL.");
        }

        calendlyUrl.searchParams.set(
          "embed_domain",
          window.location.hostname
        );

        calendlyUrl.searchParams.set("embed_type", "Inline");

        setLink(calendlyUrl.toString());

      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Something went wrong. Please try again."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    verifyPayment();

    return () => {
      active = false;
      window.removeEventListener("message", onMessage);
    };
  }, []);

  const title = error
    ? "We couldn't confirm your payment"
    : booked
      ? "You're booked!"
      : loading
        ? "Confirming your payment..."
        : link
          ? "Payment received. Now pick your time"
          : "Unable to load booking";

  const description = error
    ? error
    : booked
      ? "Your appointment has been scheduled. Check your email for the meeting details."
      : loading
        ? "Please wait while we verify your payment."
        : link
          ? "Choose a date and time below, then confirm your details."
          : "Please contact us for assistance.";

  return (
    <main className="min-h-screen bg-[#060606] text-[#F0EDE6] px-6 py-10 text-center">

      <div className="max-w-5xl mx-auto">

        <h1 className="font-display text-3xl mb-3">
          {title}
        </h1>

        <p className="text-sm text-[#A09880] mb-8">
          {description}
        </p>

        {/* Loading */}
        {loading && (
          <div className="py-16">
            <div className="w-8 h-8 border-2 border-[#C9A84C] border-t-transparent rounded-full animate-spin mx-auto" />
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="max-w-xl mx-auto border border-[#6B4141] rounded-lg p-6">
            <p className="text-sm">{error}</p>

            <button
              onClick={() => window.location.reload()}
              className="mt-5 text-sm text-[#C9A84C] underline"
            >
              Try again
            </button>
          </div>
        )}

        {/* Booking completed */}
        {booked && (
          <div className="max-w-xl mx-auto border border-[#C9A84C] rounded-lg p-8">
            <div className="text-4xl mb-4">✓</div>

            <h2 className="text-xl mb-2">
              Appointment confirmed
            </h2>

            <p className="text-sm text-[#A09880]">
              Your meeting details will be sent to your email.
            </p>
          </div>
        )}

        {/* Calendly booking */}
        {link && !booked && !loading && !error && (
          <div className="w-full overflow-hidden rounded-lg">
            <iframe
              src={link}
              title="Schedule your consultation"
              className="w-full h-212.5 border-0"
              allow="payment"
            />
          </div>
        )}

        <a
          href="/"
          className="inline-block mt-8 text-sm text-[#C9A84C] underline"
        >
          Back to website
        </a>

      </div>
    </main>
  );
}
