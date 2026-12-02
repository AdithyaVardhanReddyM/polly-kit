import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { loadSlots } from "./app/slots.ts";
import { ChatKit } from "./chat/copilot.tsx";
import "./theme/tokens.css";
import "./theme/app.css";

// Capability UI loads first: the chat's renderers and cards come from it.
void loadSlots().finally(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ChatKit>
        <App />
      </ChatKit>
    </StrictMode>,
  ),
);
