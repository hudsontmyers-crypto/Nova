// Calls Claude, running the exact operating prompt supplied for this agent,
// to perform the qualitative synthesis (bull case, bear case, confidence,
// catalyst read, final verdict) over the *real* quantitative dossier
// assembled by the deterministic data/indicator modules. The model never
// sizes a position or checks account risk — see riskManager.js and
// TRADE EXECUTION SEPARATION in the system prompt.
import Anthropic from "@anthropic-ai/sdk";
import { config, requireAnthropicKey } from "./config.js";
import { TRADING_AGENT_SYSTEM_PROMPT } from "./systemPrompt.js";

const SUBMIT_TRADE_REPORT_TOOL = {
  name: "submit_trade_report",
  description:
    "Submit the final trade decision and full FINAL TRADE REPORT after completing the entire research process " +
    "(market environment, discovery, primary research, fundamentals, technicals, catalysts, sentiment, bull case, " +
    "bear case, confidence, risk/reward, self-check). Call this exactly once, at the very end of the cycle.",
  input_schema: {
    type: "object",
    properties: {
      decision: {
        type: "string",
        enum: ["BUY", "SELL", "SHORT", "COVER", "NO TRADE"],
        description: "The single final decision. Never contradictory, never multiple.",
      },
      ticker: {
        type: "string",
        description: "Ticker symbol for the chosen asset, or 'N/A' if the decision is NO TRADE with no specific standout candidate.",
      },
      assetName: { type: "string", description: "Full name of the company/asset." },
      currentPrice: { type: "number", description: "Current/last known price. Omit if genuinely unknown." },
      direction: {
        type: "string",
        enum: ["long", "short", "none"],
        description: "long for BUY, short for SHORT, none for SELL/COVER/NO TRADE.",
      },
      entryPrice: {
        type: "number",
        description: "A single representative numeric entry price for risk-sizing purposes (e.g. the limit price, or midpoint of a proposed range). Omit for NO TRADE.",
      },
      entryDescription: {
        type: "string",
        description: "Human-readable preferred entry strategy/range, e.g. 'Limit 187.50-189.00 on pullback to rising 20-day EMA'.",
      },
      stopPrice: { type: "number", description: "Numeric stop-loss / invalidation price. Omit for NO TRADE." },
      targetPrice: { type: "number", description: "Numeric primary profit target. Omit for NO TRADE." },
      secondaryTargetPrice: { type: "number", description: "Numeric extended/secondary target, if applicable." },
      riskRewardRatioText: { type: "string", description: "e.g. '1 : 2.4' along with a one-line note on how it was derived." },
      confidence: { type: "integer", minimum: 0, maximum: 100, description: "0-100 per STEP 10. Not a win probability." },
      positionSizeGuidance: {
        type: "string",
        description: "Qualitative sizing guidance only (e.g. 'standard risk-based size', 'half size given event risk') — NOT a share count. Actual sizing is computed deterministically downstream.",
      },
      dataQualityNotes: {
        type: "array",
        items: { type: "string" },
        description: "Explicit list of data gaps/staleness/assumptions encountered this cycle (per INFORMATION FRESHNESS and BEHAVIORAL RULES). Empty array only if there truly were none.",
      },
      reportMarkdown: {
        type: "string",
        description:
          "The complete FINAL TRADE REPORT in markdown, following the exact structure from your instructions: " +
          "FINAL DECISION, TRADE THESIS, KEY EVIDENCE, CATALYSTS, TECHNICAL STRUCTURE, FUNDAMENTAL PICTURE, BULL CASE, " +
          "BEAR CASE, INVALIDATION, RISKS, ALTERNATIVE TRADE, FINAL VERDICT.",
      },
    },
    required: ["decision", "ticker", "assetName", "direction", "confidence", "dataQualityNotes", "reportMarkdown"],
  },
};

function buildOperationalNote() {
  return `OPERATIONAL NOTE (pipeline context, read before proceeding):
You are running inside an automated research pipeline for this cycle. The RESEARCH DOSSIER below was fetched by
deterministic code moments ago from SEC EDGAR (official filings), Stooq (end-of-day exchange data), and — if
present — a news API. Treat it as your live findings for this cycle, not as something to double-guess from your
own training data. Any field that is null, missing, or has an "available": false / "reason" alongside it means
that data genuinely could not be retrieved this cycle — say so explicitly in your report as a stated information
gap (per INFORMATION FRESHNESS and the BEHAVIORAL RULES against inventing data). Do not fill such gaps in from
memory or estimation and do not silently ignore them.

You have no live web/news search in this cycle beyond what is in the dossier. If the dossier's news/sentiment/
catalyst data is unavailable, explicitly flag that your STEP 6 and STEP 7 analysis is limited to what a human
supplies, technical/fundamental data, and general knowledge current only up to your training cutoff — never
present pre-cutoff knowledge as current news.

Per TRADE EXECUTION SEPARATION: you propose entry/stop/target price levels, qualitative position-size guidance,
and a confidence score. A separate deterministic system (not you) enforces account-level risk limits, computes
the actual position size, checks market hours, and blocks duplicate orders. Do not attempt to calculate a share
count against a specific dollar account balance.

You must call the submit_trade_report tool exactly once with your final answer, after working through the full
research process described in your instructions.`;
}

export async function runResearchCycle(dossier) {
  requireAnthropicKey();
  const anthropic = new Anthropic({ apiKey: config.anthropicApiKey });

  const userMessage = `${buildOperationalNote()}\n\nRESEARCH DOSSIER (JSON):\n${JSON.stringify(dossier, null, 2)}`;

  const response = await anthropic.messages.create({
    model: config.model,
    max_tokens: 16000,
    system: TRADING_AGENT_SYSTEM_PROMPT,
    tools: [SUBMIT_TRADE_REPORT_TOOL],
    tool_choice: { type: "tool", name: "submit_trade_report" },
    messages: [{ role: "user", content: userMessage }],
  });

  const toolUse = response.content.find((b) => b.type === "tool_use");
  if (!toolUse) {
    throw new Error("Model did not return a submit_trade_report tool call.");
  }
  return { proposal: toolUse.input, usage: response.usage, stopReason: response.stop_reason };
}
