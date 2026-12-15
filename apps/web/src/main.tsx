import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import { startVersionCheck } from "./versionCheck";
import { startPushRenewal } from "./push";
import "./styles.css";
import "./export.css";
import "./native.css";
import { hasBackLayers } from "./backNavigation";
import { installNativeBackButton } from "./native/backButton";
import { installExternalLinkHandler } from "./native/externalLinks";
import { installViewportVars } from "./viewport";
// Keeps dialogs and bottom sheets above the on-screen keyboard (see viewport.ts).
installViewportVars();
createRoot(document.getElementById("root")!).render(<ErrorBoundary><App /></ErrorBoundary>);
startVersionCheck();
startPushRenewal();
// Both are no-ops on the web; they only act inside a wrapped (native) app.
installExternalLinkHandler();
installNativeBackButton(hasBackLayers);
