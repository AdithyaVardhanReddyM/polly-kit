import type { ComponentType } from "react";
import { CallCard } from "./CallCard.tsx";
import { CallsPanel } from "./CallsPanel.tsx";
import { CallView, LiveCall } from "./LiveCall.tsx";
import { PhoneSettings } from "./PhoneSettings.tsx";
import { PlaceCallStep } from "./PlaceCallStep.tsx";

export { CallCard, CallsPanel, CallView, LiveCall, PhoneSettings, PlaceCallStep };

export const ui = {
  panel: CallsPanel,
  renderers: { app_place_call: PlaceCallStep } as Record<string, ComponentType<any>>,
  cards: { "phone.call": CallCard } as Record<string, ComponentType<any>>,
  settings: PhoneSettings,
};
