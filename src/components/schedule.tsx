import { useEffect, useState } from "react";

const reference = new URLSearchParams(window.location.search).get("reference") ?? "";
const api = `/api/booking-link?reference=${encodeURIComponent(reference)}`;

export default function Schedule() {
  const [link, setLink] = useState("");
  const [booked, setBooked] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(api)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setBooked(Boolean(data.used));
        setLink(data.url);
      })
      .catch((e) => setError(e.message));

    // Calendly tells us when the booking is complete
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://calendly.com") return;
      if (e.data?.event !== "calendly.event_scheduled") return;
      setBooked(true);
      fetch(api, { method: "POST" });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const [title, text] = error
    ? ["We couldn't confirm your payment", error]
    : booked
      ? ["You're booked", "Check your email for the meeting details."]
      : link
        ? ["Payment received. Now pick your time", "Choose a date and time below, then confirm your details."]
        : ["Confirming your payment...", "Please don't close this page."];

  return (
    <main className="min-h-screen bg-[#060606] text-[#F0EDE6] px-6 py-10 text-center">
      <h1 className="font-display text-3xl mb-3">{title}</h1>
      <p className="text-sm text-[#A09880] mb-6">{text}</p>
      {link && !booked && (
        <iframe
          src={`${link}${link.includes("?") ? "&" : "?"}embed_domain=${window.location.hostname}&embed_type=Inline`}
          title="Pick your time"
          className="w-full h-[75vh] border-0"
        />
      )}
      <a href="/" className="inline-block mt-6 text-sm text-[#C9A84C] underline">
        Back to website
      </a>
    </main>
  );
}