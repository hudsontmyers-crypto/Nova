#!/usr/bin/env node
// CLI entry point for the trading research agent.
import { getMarketEnvironmentFacts } from "./marketEnvironment.js";
import { scanWatchlist } from "./scanner.js";
import { buildDossier } from "./dossier.js";
import { runResearchCycle } from "./researchAgent.js";
import { validateProposal } from "./riskManager.js";
import { recordProposal, openPosition, closeTrade, loadJournal, reviewPatterns } from "./journal.js";
import { renderFullReport, saveReport } from "./report.js";
import { config } from "./config.js";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function runCycle(tickers) {
  console.log("Fetching market environment...");
  const marketEnvironment = await getMarketEnvironmentFacts();

  console.log(`Building research dossier for: ${tickers.join(", ")}`);
  const dossier = await buildDossier({ tickers, marketEnvironment });

  console.log(`Running research cycle via ${config.model}...`);
  const { proposal } = await runResearchCycle(dossier);

  const direction = proposal.direction === "long" ? "long" : proposal.direction === "short" ? "short" : null;
  const journal = await loadJournal();
  const riskVerdict = validateProposal({
    decision: proposal.decision,
    ticker: proposal.ticker,
    direction,
    entry: proposal.entryPrice ?? null,
    stop: proposal.stopPrice ?? null,
    target: proposal.targetPrice ?? null,
    config,
    journal,
  });

  let journalEntry = null;
  if (proposal.decision === "BUY" || proposal.decision === "SHORT") {
    journalEntry = await recordProposal({
      ticker: proposal.ticker,
      decision: proposal.decision,
      direction,
      thesisSummary: proposal.entryDescription || (proposal.reportMarkdown || "").slice(0, 300),
      confidence: proposal.confidence,
      entryPrice: proposal.entryPrice ?? null,
      stopPrice: proposal.stopPrice ?? null,
      targetPrice: proposal.targetPrice ?? null,
      secondaryTargetPrice: proposal.secondaryTargetPrice ?? null,
      positionSizing: riskVerdict.positionSizing,
    });
  }

  const fullMarkdown = renderFullReport({ proposal, riskVerdict, journalEntry });
  const filePath = await saveReport({ ticker: proposal.ticker, decision: proposal.decision, markdown: fullMarkdown });

  console.log("\n" + fullMarkdown + "\n");
  console.log(`Saved report to ${filePath}`);
}

async function main() {
  const [, , command, ...rest] = process.argv;
  const { positional, flags } = parseArgs(rest);

  switch (command) {
    case "analyze": {
      const ticker = positional[0]?.toUpperCase();
      if (!ticker) throw new Error("Usage: analyze <TICKER>");
      await runCycle([ticker]);
      break;
    }
    case "scan": {
      const watchlist = (flags.watchlist ? String(flags.watchlist).split(",") : config.defaultWatchlist).map((t) =>
        t.trim().toUpperCase()
      );
      const top = Number(flags.top) || 3;
      console.log(`Scanning ${watchlist.length} tickers for candidates: ${watchlist.join(", ")}`);
      const { ranked, failed } = await scanWatchlist(watchlist);
      if (failed.length) {
        console.log("Data unavailable for: " + failed.map((f) => `${f.ticker} (${f.reason})`).join("; "));
      }
      const shortlist = ranked.slice(0, top).map((r) => r.ticker);
      if (shortlist.length === 0) {
        console.log("No candidates had usable data this cycle. NO TRADE.");
        return;
      }
      console.log(`Shortlist by momentum/volume score: ${shortlist.join(", ")}`);
      await runCycle(shortlist);
      break;
    }
    case "journal": {
      const sub = positional[0];
      if (sub === "list") {
        const journal = await loadJournal();
        for (const t of journal.trades) {
          console.log(`#${t.id} ${t.ticker} ${t.decision} status=${t.status} confidence=${t.confidence}`);
        }
        if (journal.trades.length === 0) console.log("Journal is empty.");
      } else if (sub === "review") {
        const journal = await loadJournal();
        console.log(JSON.stringify(reviewPatterns(journal), null, 2));
      } else if (sub === "open") {
        const id = positional[1];
        if (!id || !flags["entry-date"] || !flags.price) {
          throw new Error("Usage: journal open <id> --entry-date YYYY-MM-DD --price <fillPrice>");
        }
        const trade = await openPosition(id, { entryDate: flags["entry-date"], filledPrice: Number(flags.price) });
        console.log("Opened:", trade);
      } else if (sub === "close") {
        const id = positional[1];
        if (!id || !flags["exit-date"] || !flags.price) {
          throw new Error('Usage: journal close <id> --exit-date YYYY-MM-DD --price <exitPrice> [--reason "..."] [--thesis-correct true|false] [--notes "..."]');
        }
        const trade = await closeTrade(id, {
          exitDate: flags["exit-date"],
          exitPrice: Number(flags.price),
          exitReason: flags.reason,
          thesisCorrect: flags["thesis-correct"] === undefined ? null : flags["thesis-correct"] === "true",
          notes: flags.notes,
        });
        console.log("Closed:", trade);
      } else {
        console.log("Usage: journal <list|review|open|close> ...");
      }
      break;
    }
    default:
      console.log(`Autonomous Trading Research & Decision Agent

Usage:
  node src/trading/cli.js analyze <TICKER>
  node src/trading/cli.js scan [--watchlist AAPL,MSFT,...] [--top 3]
  node src/trading/cli.js journal list
  node src/trading/cli.js journal review
  node src/trading/cli.js journal open <id> --entry-date YYYY-MM-DD --price 190.50
  node src/trading/cli.js journal close <id> --exit-date YYYY-MM-DD --price 200 [--reason "target hit"] [--thesis-correct true] [--notes "..."]`);
  }
}

main().catch((err) => {
  console.error("Trading agent error:", err.message);
  process.exit(1);
});
