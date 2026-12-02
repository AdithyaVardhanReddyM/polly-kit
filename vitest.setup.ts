// Every test runs on stand-ins. A run that can see a real capability key fails,
// so a test can never reach a paid service by accident.
process.env.APP_STANDINS = "all";

/** Every capability secret (manifest `secrets`); a server test checks the list is complete. */
export const REAL_KEYS = [
  "DAYTONA_API_KEY", "E2B_API_KEY", "EXE_TOKEN",
  "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY",
  "ELEVENLABS_API_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN",
  "BROWSERBASE_API_KEY", "MEM0_API_KEY", "ZEP_API_KEY", "GLEN_API_KEY", "GLEN_ORG_ID",
  "COMPOSIO_API_KEY",
];
const seen = REAL_KEYS.filter((k) => process.env[k]);
if (seen.length && process.env.APP_ALLOW_REAL !== "1") {
  throw new Error(`Tests refuse to run with real keys in env: ${seen.join(", ")}. Unset them or set APP_ALLOW_REAL=1.`);
}
