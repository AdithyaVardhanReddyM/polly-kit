// The item model lives in packages/acp (the contract). Re-exported here so the server and the
// web can read it without depending on the ACP client itself.
export type * from "../../acp/src/items.ts";
