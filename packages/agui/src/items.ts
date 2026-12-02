// The item model lives in packages/acp (the contract). Re-exported here so the server and the
// web can read it from one place; `@polly-kit/acp/items` is types only, no ACP client.
export type * from "@polly-kit/acp/items";
