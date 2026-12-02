import { createApp } from "./lib/app.js";
import { makeRunAdb } from "./lib/adb.js";
import { parseAllowlist, isValidTarget } from "./lib/security.js";

const target = process.env.ANDROID_TARGET || "";
if (target && !isValidTarget(target)) {
  console.error("ANDROID_TARGET non valido (atteso host:porta)");
  process.exit(1);
}

const app = createApp({
  apiKey: process.env.API_KEY || "",
  runAdb: makeRunAdb({ target }),
  allowlist: parseAllowlist(process.env.ALLOWED_PACKAGES),
  enableText: process.env.ENABLE_TEXT === "true",
  // Opt-in esplicito: prefissi della lista nera permanente da sbloccare (es. com.whatsapp)
  override: parseAllowlist(process.env.HARD_DENY_OVERRIDE),
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`android-mcp-bridge in ascolto sulla porta ${port}`));
