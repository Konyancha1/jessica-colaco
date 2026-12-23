// src/components/PaymentPanel.tsx
import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";

const button =
  "flex items-center justify-center gap-2 w-full py-4 text-sm tracking-[0.15em] uppercase font-bold transition-colors bg-[#C9A84C] text-[#0A0A0A] hover:bg-[#F0C040] disabled:opacity-50";

export default function PaymentPanel() {
  const [reference] = useState(() =>
    new URLSearchParams(window.location.search).get("reference"),
  );
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(Boolean(reference));
  const box = useRef<HTMLDivElement>(null);

  // Runs when Paystack sends the buyer back with ?reference=...
  useEffect(() => {
    if (!reference) return;
    box.current?.scrollIntoView({ block: "center" });
    fetch(`/api/booking-link?reference=${encodeURIComponent(reference)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setLink(data.url);
      })
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  }, [reference]);

  async function pay() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      window.location.assign(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <div ref={box} className="mt-8">
      {link ? (
        <a href={link} target="_blank" rel="noopener noreferrer" className={button}>
          Pick your time <ArrowRight size={16} />
        </a>
      ) : (
        <>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Your email"
            aria-label="Your email"
            className="w-full mb-3 px-4 py-3 text-sm bg-transparent border border-[#1E1E1E] text-[#F0EDE6]"
          />
          <button onClick={pay} disabled={busy || !email.includes("@")} className={button}>
            {busy ? "Please wait..." : "Pay to Book"} <ArrowRight size={16} />
          </button>
        </>
      )}
      {error && <p className="text-center text-xs text-red-400 mt-3">{error}</p>}
      <p className="text-center text-[11px] text-[#555] mt-4 leading-relaxed">
        {link
          ? "Payment confirmed. This link works for one booking."
          : "Pay securely with Paystack, then choose your time on Calendly."}
      </p>
    </div>
  );
}