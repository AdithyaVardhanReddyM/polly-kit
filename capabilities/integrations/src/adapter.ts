// The one interface the app uses for outside apps (mail, notes, calendars, ...).
// Every provider and the stand-in implement it. `userId` is this install's id: one
// Composio user per install, never an email.

export interface AppInfo {
  slug: string; // "gmail" (Composio toolkit slug)
  name: string; // "Gmail"
  linked: boolean;
}

export interface ActionInfo {
  slug: string; // "GMAIL_SEND_EMAIL"
  app: string;
  description: string;
  /** Provider hints: readOnlyHint, createHint, updateHint, destructiveHint, ... */
  hints: string[];
  /** JSON schema of the arguments, when the provider gives one. */
  input?: Record<string, unknown>;
}

export interface IntegrationsAdapter {
  readonly kind: "standin" | "composio";
  /** The user id this install acts as. */
  readonly userId: string;
  /** Where grants.json lives. */
  readonly dataDir: string;
  apps(userId: string): Promise<AppInfo[]>;
  findActions(userId: string, app: string, query: string): Promise<ActionInfo[]>;
  /** One action by slug, or undefined when the app has no such action. */
  action(userId: string, app: string, action: string): Promise<ActionInfo | undefined>;
  run(userId: string, app: string, action: string, args: Record<string, unknown>): Promise<unknown>;
  /** Starts a sign-in for the app. The url is for the user's browser. */
  connect(userId: string, app: string): Promise<{ url: string }>;
  linked(userId: string, app: string): Promise<boolean>;
}

/** A failure told in a plain sentence. Provider error text never goes in here. */
export class IntegrationsError extends Error {
  override name = "IntegrationsError";
}
