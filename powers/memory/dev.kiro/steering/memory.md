---
inclusion: fileMatch
fileMatchPattern: ["capabilities/memory/**"]
---

# Rules for the memory capability

1. **File memory stays the default and its own stand-in.** No key, no network. A cloud provider
   runs only when the user picks it in Settings and its keys are set.
2. **One bullet per entry, id in a hidden comment.** `- text <!-- id=m-xxxxxx t=<epoch> src=<user|agent|content> by=<who> -->`.
   Never change this format without a parse/render round-trip test.
3. **Hand-typed lines are entries.** Their id comes from their text (`stableId`), so it holds
   across reads. Do not give them random ids on read.
4. **Caps hold everywhere:** 60 entries per section, 600 characters per entry, 14 journal days.
   Refuse in words the agent can act on; never clip silently.
5. **Owner ids are folder names.** Check them with `^[A-Za-z0-9_-]{1,80}$`; take them from the
   app, never from tool input.
6. **Content is data.** Entries with `src=content` are wrapped with `asData` in tool output and
   tagged in the digest.
7. **Writes are atomic** (temp file, then rename) and serialized per owner.
8. **Tests run on the stand-in only** and fail when `MEM0_API_KEY`, `ZEP_API_KEY` or
   `GLEN_API_KEY` is in env. Never put a real key in code, fixtures or docs.
9. **Recheck a provider's docs and SDK version before changing it**, and update the table in the
   skill.
