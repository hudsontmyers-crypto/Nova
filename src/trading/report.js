import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";

function riskSectionMarkdown(riskVerdict) {
  if (!riskVerdict) return "";
  const lines = [];
  lines.push("---", "", "## DETERMINISTIC RISK & EXECUTION LAYER", "");
  lines.push(
    "_Everything below this line is computed by deterministic code, independent of the model above — per_ " +
      "_TRADE EXECUTION SEPARATION. It is a sizing/gating check, not a broker order._",
    ""
  );

  if (riskVerdict.marketHours) {
    lines.push(
      `**Market hours:** ${riskVerdict.marketHours.isOpen ? "OPEN" : "CLOSED"} ` +
        `(${riskVerdict.marketHours.weekday} ${riskVerdict.marketHours.localTimeEt} ET). ${riskVerdict.marketHours.note}`
    );
  }

  if (riskVerdict.positionSizing) {
    const s = riskVerdict.positionSizing;
    lines.push(
      "",
      "**Position sizing (computed from configured account risk parameters):**",
      `- Direction: ${s.direction}`,
      `- Entry: ${s.entry} | Stop: ${s.stop} | Target: ${s.target ?? "N/A"}`,
      `- Risk per unit: ${s.riskPerUnit.toFixed(4)} | Reward per unit: ${s.rewardPerUnit != null ? s.rewardPerUnit.toFixed(4) : "N/A"}`,
      `- Risk/reward (recomputed, independent of the model's stated ratio): ${s.riskRewardRatio != null ? s.riskRewardRatio.toFixed(2) : "N/A"}`,
      `- Max dollar risk allowed: $${s.maxDollarRisk}`,
      `- Computed position size: ${s.units} units (≈ $${s.positionValue}, ${s.positionPctOfAccount}% of account)`,
      `- Dollar risk at this size: $${s.dollarRiskAtSize}`
    );
  } else if (riskVerdict.executionReady !== undefined && !riskVerdict.positionSizing) {
    lines.push("", "_No position sizing computed (decision was NO TRADE / SELL / COVER, or sizing was blocked — see below)._");
  }

  if (riskVerdict.blockers?.length) {
    lines.push("", "**BLOCKERS (execution NOT ready):**");
    for (const b of riskVerdict.blockers) lines.push(`- ${b}`);
  }
  if (riskVerdict.warnings?.length) {
    lines.push("", "**Warnings:**");
    for (const w of riskVerdict.warnings) lines.push(`- ${w}`);
  }
  lines.push("", `**Execution ready:** ${riskVerdict.executionReady ? "YES" : "NO"}`);
  return lines.join("\n");
}

export function renderFullReport({ proposal, riskVerdict, journalEntry }) {
  const parts = [proposal.reportMarkdown.trim(), "", riskSectionMarkdown(riskVerdict)];
  if (journalEntry) {
    parts.push("", `_Recorded in trade journal as entry #${journalEntry.id} (status: ${journalEntry.status})._`);
  }
  parts.push(
    "",
    "---",
    "_This is a research/decision proposal from an autonomous analysis agent, not investment advice and not an " +
      "executed order. No trade is placed automatically — a human or a separately governed execution system " +
      "decides whether and how to act on it._"
  );
  return parts.join("\n");
}

export async function saveReport({ ticker, decision, markdown }) {
  await fs.mkdir(config.reportsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeTicker = (ticker || "NA").replace(/[^A-Za-z0-9^_-]/g, "");
  const filePath = path.join(config.reportsDir, `${safeTicker}-${decision.replace(/\s+/g, "_")}-${stamp}.md`);
  await fs.writeFile(filePath, markdown);
  return filePath;
}
