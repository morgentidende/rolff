import { Component, type ReactNode } from "react";
import { detectLang } from "./i18n";

/** Last-resort boundary: a render error must never leave a blank white page.
 * Shows a calm message in the user's language with a reload button. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { /* Never log content; the reload below is the recovery path. */ }
  render() {
    if (!this.state.failed) return this.props.children;
    const da = detectLang() === "da";
    return (
      <main className="convempty" role="alert">
        <p><strong>{da ? "Noget gik galt." : "Something went wrong."}</strong></p>
        <p className="meta">{da
          ? "Rolff kunne ikke vise siden. Dine beskeder er ikke væk – prøv at genindlæse."
          : "Rolff could not show the page. Your messages are not gone – try reloading."}</p>
        <button type="button" className="invite-btn invite-btn-lg" onClick={() => location.reload()}>
          {da ? "Genindlæs Rolff" : "Reload Rolff"}
        </button>
      </main>
    );
  }
}
