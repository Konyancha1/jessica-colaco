import { useState } from "react";
import { ArrowRight } from "lucide-react";

export default function PaymentPanel() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  
  async function pay() {
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Unable to start payment.");
      }

      if (!data.url || !data.reference) {
        throw new Error("Invalid checkout response.");
      }

      window.location.assign(data.url);

    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Something went wrong."
      );

      setBusy(false);
    }
  }

  return (
    <div className="mt-8">
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Your email"
        aria-label="Your email"
        className="w-full mb-3 px-4 py-3 text-sm bg-transparent border border-[#1E1E1E] text-[#F0EDE6]"
      />
      <button
        onClick={pay}
        disabled={busy || !email.includes("@")}
        className="flex items-center justify-center gap-2 w-full py-4 text-sm tracking-[0.15em] uppercase font-bold transition-colors bg-[#C9A84C] text-[#0A0A0A] hover:bg-[#F0C040] disabled:opacity-50"
      >
        {busy ? "Please wait..." : "Pay to Book"} <ArrowRight size={16} />
      </button>
      {error && <p className="text-center text-xs text-red-400 mt-3">{error}</p>}
      <p className="text-center text-[11px] text-[#555] mt-4 leading-relaxed">
        After paying, you'll pick your session time on the next page.
      </p>
    </div>
  );
}