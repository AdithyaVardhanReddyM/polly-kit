import { AppsPanel } from "./AppsPanel.tsx";
import { ConnectCard, RunCard } from "./Cards.tsx";
import { IntegrationsSettings } from "./IntegrationsSettings.tsx";

export const ui = {
  panel: AppsPanel,
  cards: {
    "integrations.run": RunCard,
    "integrations.connect": ConnectCard,
  },
  settings: IntegrationsSettings,
};
