#!/usr/bin/env node
// Retention for the daily history files: the 15-minute files (YYYY-MM-DD.json)
// expire after 90 days, the hourly ones (YYYY-MM-DD-hourly.json) are kept for
// good – they are the only long-term record (~2 MB per year and country).
// A 15-minute file without an hourly counterpart is kept as well.
// Also writes daily.json with one [date, price, renewable share] row per day:
// the app's calendar and its 90-day and one-year views read it.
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

function average(values, digits) {
  const known = values.filter(v => v != null);
  return known.length ? Number((known.reduce((sum, v) => sum + v, 0) / known.length).toFixed(digits)) : null;
}

function writeDailyAverages(historyDir) {
  if (!fs.existsSync(historyDir)) return;
  const names = fs.readdirSync(historyDir).filter(name => DAY_FILE.test(name)).sort();
  // '-hourly.json' sorts before '.json', so the hourly file wins
  const fileByDay = new Map(names.reverse().map(name => [name.slice(0, 10), name]));
  const days = [];
  for (const [day, name] of [...fileByDay].reverse()) {
    try {
      const { data } = JSON.parse(fs.readFileSync(path.join(historyDir, name), "utf8"));
      days.push([day, average(data.map(d => d.marketprice), 2), average(data.map(d => d.renewable_share), 1)]);
    } catch (error) {
      console.warn(`⚠️ ${name} skipped in daily.json: ${error.message}`);
    }
  }
  fs.writeFileSync(path.join(historyDir, "daily.json"), JSON.stringify({ days }));
}

if (require.main === module) {
  const historyDir = process.argv[2];
  if (!historyDir) {
    console.error("Usage: node scripts/cleanup-history.js <historyDir>");
    process.exit(1);
  }
  const deleted = cleanupHistory(historyDir);
  writeDailyAverages(historyDir);
  console.log(`🧹 ${historyDir}: ${deleted.length} 15-minute files older than ${DAYS_TO_KEEP} days removed, hourly files kept`);
}

module.exports = { cleanupHistory, writeDailyAverages };
