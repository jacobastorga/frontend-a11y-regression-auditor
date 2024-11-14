import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

/** `?broken` leaves out the Escape handler, a mistake that is easy to miss with a mouse. */
const broken = new URLSearchParams(location.search).has("broken");

function Dialog({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector("button")?.focus(), []);
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label="Confirm"
      style={{ position: "fixed", inset: 100, background: "#fff", border: "1px solid" }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !broken) onClose();
        if (event.key !== "Tab") return;
        const items = [...box.current!.querySelectorAll("button")];
        const next = items.indexOf(document.activeElement as HTMLButtonElement) + (event.shiftKey ? -1 : 1);
        event.preventDefault();
        items[(next + items.length) % items.length]!.focus();
      }}
    >
      <button onClick={onClose}>Cancel</button> <button data-testid="confirm">Delete order</button>
    </div>
  );
}

function App() {
  const [open, setOpen] = useState(false);
  return (
    <main>
      <h1>Order 17</h1>
      <button id="open" onClick={() => setOpen(true)}>
        Delete
      </button>
      {open && <Dialog onClose={() => setOpen(false)} />}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
