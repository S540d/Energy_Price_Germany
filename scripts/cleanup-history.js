#!/usr/bin/env node
// Retention for the daily history files: the 15-minute files (YYYY-MM-DD.json)
// expire after 90 days, the hourly ones (YYYY-MM-DD-hourly.json) are kept for
// good – they are the only long-term record (~2 MB per year and country).
// A 15-minute file without an hourly counterpart is kept as well.
// Also writes days.json, the list of days the app offers in its calendar.
//
// Usage: node scripts/cleanup-history.js <historyDir>

const fs = require("fs");
const path = require("path");

const DAYS_TO_KEEP = 90;
const RAW_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})(-hourly)?\.json$/;

function cleanupHistory(historyDir, now = new Date()) {
  if (!fs.existsSync(historyDir)) return [];

  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - DAYS_TO_KEEP);
  const cutoffDay = cutoff.toISOString().slice(0, 10);

  const names = new Set(fs.readdirSync(historyDir));
  const expired = [...names].filter(name => {
    const day = RAW_FILE.exec(name)?.[1];
    return day && day < cutoffDay && names.has(`${day}-hourly.json`);
  });
  expired.forEach(name => fs.unlinkSync(path.join(historyDir, name)));
  return expired;
}

function writeDayIndex(historyDir) {
  if (!fs.existsSync(historyDir)) return;
  const days = new Set(fs.readdirSync(historyDir).flatMap(name => DAY_FILE.exec(name)?.[1] ?? []));
  fs.writeFileSync(path.join(historyDir, "days.json"), JSON.stringify({ days: [...days].sort() }));
}

if (require.main === module) {
  const historyDir = process.argv[2];
  if (!historyDir) {
    console.error("Usage: node scripts/cleanup-history.js <historyDir>");
    process.exit(1);
  }
  const deleted = cleanupHistory(historyDir);
  writeDayIndex(historyDir);
  console.log(`🧹 ${historyDir}: ${deleted.length} 15-minute files older than ${DAYS_TO_KEEP} days removed, hourly files kept`);
}

module.exports = { cleanupHistory, writeDayIndex };
