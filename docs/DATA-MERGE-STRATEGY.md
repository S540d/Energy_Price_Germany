# 🔗 Data Merge Strategy Documentation

## 📊 Overview

Since **October 12, 2025**, the application uses a **hybrid data strategy** that combines Energy Charts and aWATTar data to maximize forecast coverage.

## 🎯 Problem & Solution

### Problem
- **Energy Charts**: High-quality data with renewable share, but limited time horizon (~24h)
- **aWATTar**: Extended forecast horizon (~48h+), but no renewable share data

### Solution
Smart data merging that uses the best of both sources:
1. **Energy Charts** as primary source (high quality + renewable data)
2. **aWATTar** as supplement when Energy Charts coverage is insufficient
3. **aWATTar** as fallback when Energy Charts is unavailable

## 🔄 Merge Logic

```
┌─────────────────────────────────────────────────────────┐
│                  Decision Tree                           │
└─────────────────────────────────────────────────────────┘

Energy Charts available?
├─ YES → Load Energy Charts data
│         ├─ aWATTar available?
│         │  ├─ YES → Check time difference
│         │  │        ├─ Difference >= 3h? 
│         │  │        │  ├─ YES → Supplement with aWATTar
│         │  │        │  │        Source: "energy-charts"
│         │  │        │  │        Data: EC + AW (future only)
│         │  │        │  └─ NO  → Use Energy Charts only
│         │  │        │           Source: "energy-charts"
│         │  │        │           Data: EC only
│         │  └─ NO  → Use Energy Charts only
│         │           Source: "energy-charts"
│         │           Data: EC only
│         
└─ NO  → Load aWATTar as fallback
          Source: "awattar"
          Data: AW only (hourly, no interpolation)
```

## 📋 Merge Rules

### Rule 1: Energy Charts Priority
- Energy Charts data is **always preferred** for its time range
- aWATTar **never overwrites** Energy Charts data

### Rule 2: 3-Hour Minimum Gap
- Supplement only if aWATTar extends coverage by **≥ 3 hours**
- Prevents unnecessary API calls and data bloat for marginal gains

### Rule 3: Future-Only Supplementation
- Only aWATTar data with `start_timestamp >= lastEnergyChartsTimestamp` is added
- Ensures no duplicates or conflicts

### Rule 4: Source Attribution
- `source` remains `"energy-charts"` when supplemented
- Only becomes `"awattar"` in complete fallback scenario

## 🔢 Data Format Consistency

### Energy Charts Data Points (15-minute intervals)
```json
{
  "start_timestamp": 1728748800000,
  "end_timestamp": 1728749700000,  // 15 minutes later
  "marketprice": 85.52,
  "renewable_share": 26.0,
  "unit": "Eur/MWh",
  "interpolated": false
}
```

### Supplemental aWATTar Data Points (interpolated to 15-minute intervals)
```json
{
  "start_timestamp": 1728835200000,
  "end_timestamp": 1728835900000,  // 15 minutes later
  "marketprice": 93.45,
  "renewable_share": null,  // ← aWATTar has no renewable data
  "unit": "Eur/MWh",
  "interpolated": false  // ← First 15-min of hour = real data
}
{
  "start_timestamp": 1728835900000,
  "end_timestamp": 1728836800000,  // 15 minutes later
  "marketprice": 93.45,
  "renewable_share": null,  // ← aWATTar has no renewable data
  "unit": "Eur/MWh",
  "interpolated": true  // ← 2nd, 3rd, 4th 15-min = interpolated
}
```

**Note**: aWATTar hourly data is interpolated to 15-minute intervals:
- First 15-min interval (j=0): `interpolated: false` (real hourly value)
- Subsequent intervals (j>0): `interpolated: true` (interpolated from hourly)
- aWATTar has **no renewable_share data** (always `null`)
- Charts display interpolated values with dimmed opacity (0.4 vs 0.9)
- **Missing renewable data** shown as grey fading bars (random height based on last valid value)
- New Energy Charts data automatically overwrites aWATTar+interpolated data

## 📈 Typical Results

### Before Supplementation
- **Source**: Energy Charts only
- **Coverage**: ~24 hours
- **Data points**: 96 (15-min intervals)
- **Renewable data**: Complete

### After Supplementation
- **Source**: Energy Charts (supplemented)
- **Coverage**: ~46 hours
- **Data points**: 184 (96 EC @ 15min + 88 AW interpolated @ 15min)
- **Renewable data**: First 24h complete, then null
- **Resolution**: Uniform 15-min (EC real, AW interpolated with markers)

## 🛠️ Implementation Files

### Modified Files
1. **`.github/workflows/fetch.yml`**
   - Automated hourly updates via GitHub Actions
   - Fetches both APIs
   - Applies merge logic
   
2. **`update-marketdata.js`**
   - Manual local updates
   - Same merge logic as workflow
   - Better console output for debugging

### Unchanged Files
- `services/energyDataManager.ts` - Frontend loader works with any source
- `config.js` - Paths unchanged
- `services/energyApi.ts` - API endpoints unchanged

## 🔍 Example Scenarios

### Scenario 1: Normal Operation (Supplementation)
```
Energy Charts: 00:00 → 23:45 (96 points, 24h)
aWATTar:       00:00 → 18:45 (76 points, 43h)
Difference:    19 hours ✓ (>= 3h)

Result: 
├─ Use: EC[00:00-23:45] + AW[00:00-18:45]
├─ Total: 172 points
└─ Source: "energy-charts"
```

### Scenario 2: Minimal Extension (No Supplement)
```
Energy Charts: 00:00 → 23:45 (96 points, 24h)
aWATTar:       00:00 → 01:30 (106 points, 25.5h)
Difference:    1.5 hours ✗ (< 3h)

Result:
├─ Use: EC[00:00-23:45] only
├─ Total: 96 points
└─ Source: "energy-charts"
```

### Scenario 3: Energy Charts Failure (Fallback)
```
Energy Charts: ✗ Failed
aWATTar:       00:00 → 23:00 (24 points, 24h)

Result:
├─ Use: AW[00:00-23:00] only
├─ Total: 24 points (hourly, no interpolation)
└─ Source: "awattar"
```

### Scenario 4: Both APIs Failed
```
Energy Charts: ✗ Failed
aWATTar:       ✗ Failed

Result: Process exits with error (no data available)
```

## 🧪 Testing

### Local Test
```bash
# Run manual update
node update-marketdata.js

# Expected output should show:
# - Both API fetch results
# - Time difference calculation
# - Supplementation decision
# - Final coverage statistics
```

### Validation Queries
```bash
# Check data source
jq '.source' public/data/marketdata.json

# Count data points
jq '.data | length' public/data/marketdata.json

# Check for renewable_share transition
jq '.data[95:97] | .[] | {ts: .start_timestamp, renewable: .renewable_share}' public/data/marketdata.json
```

## 🎯 Key Innovation: 48h Renewable Forecast + aWATTar Prices

**Discovery (Nov 19, 2025)**: Energy Charts provides **48h renewable forecast** but only **24h price data**.

### What this means:
- **Energy Charts Renewable Forecast**: Extends 48 hours into the future (today + tomorrow)
- **Energy Charts Prices**: Only available for today (~24h)
- **aWATTar Prices**: Available for today + tomorrow (~24-48h)

### Smart Solution:
Instead of discarding tomorrow's renewable forecast, we now **combine the best of both**:

1. **Today**: Energy Charts price + Energy Charts renewable ✅
2. **Tomorrow**: aWATTar price + Energy Charts renewable ✅✅

### Result:
- Full renewable share data for **48 hours** (no grey bars for tomorrow!)
- Price data from optimal sources (EC for today, AW for tomorrow)
- **No ENTSO-E needed** - we already have all the data!

### Evidence:
Testing on November 19, 2025:
- Energy Charts **Prices**: 96 points (today 23:00 to tomorrow 22:45 UTC)
- Energy Charts **Renewables**: 192 points (today 23:00 to day-after-tomorrow 22:45 UTC!)
- aWATTar **Prices**: 24 points (today 19:00 to tomorrow 19:00 UTC)

**Previous approach**: Discarded 96 renewable-only points → grey bars for tomorrow
**New approach v3.1**: Enrich 96 renewable-only points with aWATTar prices → full green bars! 🎉

## 📅 Update Schedule

- **Frequency**: 2x daily at 12:00 and 15:00 UTC (`0 12,15 * * *`)
- **What gets updated**:
  - **12:00 UTC (13:00 CET)**: Today's Energy Charts data (published overnight) + tomorrow's aWATTar prices
  - **15:00 UTC (16:00 CET)**: Refresh with any updated data + tomorrow's aWATTar prices (published ~14:00 CET)
- **Trigger**: Cron schedule + manual dispatch available
- **Auto-deploy**: Changes trigger automatic rebuild and deployment
- **Compare Logic**: Commits when max timestamp changes (simple, reliable)

## 🎯 Benefits

1. ✅ **Extended Coverage**: Up to 43+ hours instead of 24 hours
2. ✅ **Quality Preserved**: Energy Charts data with renewable share for first 24h
3. ✅ **Resilience**: Automatic fallback if primary source fails
4. ✅ **Efficiency**: Only supplements when gap is significant (≥3h)
5. ✅ **Transparency**: Source field clearly indicates data origin

## 💾 Data Storage Strategy

### Current Storage Usage
- **marketdata.json**: ~70-150KB (7 days of 15-min data = ~672 points)
- **Daily history file**: ~15KB (24h of 15-min data = 96 points)
- **Archive per update**: ~70-150KB (full 7-day snapshot, for audit trail)
- **Updates**: 2x daily (12:00 + 15:00 UTC)

### Retention Policy
- **Live data** (`marketdata.json`): 7 days rolling window
- **History files, 15-min** (`YYYY-MM-DD.json`): 90 days retention (for app historical data feature)
- **History files, hourly** (`YYYY-MM-DD-hourly.json`): kept permanently, the only long-term record
- **Archives**: 90 days retention (audit trail, redundant backup)
- **Cleanup**: Automatic during each data update

### Storage Calculations (100MB budget)
```
History (optimized for app):
- Per day: ~15KB (single day, 96 points)
- 90 days: 90 × 15KB = ~1.4MB
- Hourly, permanent: 365 × ~5KB = ~2MB per year and country (7 countries: ~13MB per year)

Archives (audit/backup):
- Per update: ~150KB
- Per day: 2 × 150KB = 300KB
- 90 days: 90 × 300KB = ~27MB

Total: ~1.4MB (history) + ~27MB (archive) = ~28MB
Storage utilization: ~28% of 100MB budget
```

### Storage Structure
```
public/data/
├── marketdata.json              # Current live data (7 days rolling)
├── history/                     # For app historical data feature
│   ├── 2025-11-17.json         # ~15KB (96 points, single day)
│   ├── 2025-11-16.json
│   ├── 2025-11-16-hourly.json # ~5KB (24 points), kept permanently
│   └── ... (90 days of 15-min files)
└── archive/                     # Audit trail / backup
    ├── marketdata_2025-11-17T12.json  # ~150KB (7-day snapshot)
    ├── marketdata_2025-11-17T15.json
    └── ... (90 days of snapshots)
```

### Daily History File Format
```json
{
  "date": "2025-11-17",
  "source": "energy-charts",
  "data": [
    {
      "start_timestamp": 1731801600000,
      "end_timestamp": 1731802500000,
      "marketprice": 85.52,
      "renewable_share": 45.2,
      "unit": "Eur/MWh",
      "interpolated": false
    },
    // ... 96 entries (24h @ 15min)
  ]
}
```

### Benefits for App Historical Data
1. **Small files** (~15KB) - Fast loading for mobile apps
2. **Granular selection** - Load only the days you need
3. **No decompression** - Direct JSON access
4. **Predictable naming** - `YYYY-MM-DD.json` format
5. **Complete days only** - Skips incomplete data (requires 92+ of 96 points)

### Cleanup Process
The GitHub Actions workflow automatically:
1. Creates new archive with timestamp (snapshot)
2. Extracts yesterday's data into history file (if complete)
3. Removes archives older than 90 days
4. Removes 15-min history files older than 90 days (`scripts/cleanup-history.js`), keeps the hourly ones
5. Commits additions and deletions

## 📝 Maintenance Notes

- No path changes required (data paths remain consistent)
- Config.js unchanged (only API logic modified)
- Frontend components work transparently with supplemented data
- Archive system automatically cleans up old files
- Storage growth is bounded by 90-day retention limit

---

## 🌍 Regional Data Caching Strategy (v1.3.0 - January 2026)

### Problem
- Energy Charts Signal API called every 15 minutes for regional data
- ~96 API calls per day per postal code
- Unnecessary requests for same data within same day
- Regional data doesn't change significantly hourly

### Solution: Daily Regional Cache with Persistent Storage

**Caching Architecture:**
```
┌─────────────────────────────────────────┐
│   Request Regional Data                  │
└──────────────┬──────────────────────────┘
               │
               ├─→ Check Persistent Storage
               │   ├─ Valid postal code? ✓
               │   ├─ Same day? ✓
               │   └─ YES → Return cached data ✓
               │
               ├─→ Check Memory Cache (15 min TTL)
               │   └─ YES → Return cached data ✓
               │
               └─→ Fetch from Energy Charts API
                   ├─ Save to memory cache (15 min)
                   └─ Save to persistent storage (daily TTL)
```

**Key Features:**
- **Dual-Layer Caching**: Memory (15 min) + Persistent (daily)
- **Postal Code Specific**: Only current PLZ cached, invalidates on change
- **Automatic Invalidation**: After midnight (local time)
- **Cross-Platform**: localStorage (Web) + AsyncStorage (iOS/Android)
- **Error Resilience**: Fire-and-forget storage writes, graceful degradation

**Implementation Details:**

```typescript
// Cache entry structure
interface PersistentRegionalCacheEntry {
  postalCode: string;
  data: RegionalDataResponse;
  cachedDate: string;  // YYYY-MM-DD format
  timestamp: number;   // Unix timestamp
}

// Key methods in energyDataManager.ts
- getCurrentDateString(): string  // Returns YYYY-MM-DD format
- loadRegionalCacheFromStorage(postalCode): Promise<RegionalDataResponse | null>
- saveRegionalCacheToStorage(postalCode, data): Promise<void>
- invalidateRegionalCache(): Promise<void>  // Clears both caches
```

**Fetch Logic in `fetchRegionalData()`:**

1. **Check persistent storage** (daily validation)
   - Validate postal code matches
   - Validate date hasn't changed
   - Return if valid

2. **Check memory cache** (15 min fallback)
   - Return if within TTL

3. **Fetch from API**
   - Energy Charts Signal API
   - Handle errors gracefully

4. **Save to both caches**
   - Memory cache with 15-min TTL
   - Persistent storage with daily TTL

**Performance Gains:**
```
Before: ~96 API calls per day per postal code
After:  1-2 API calls per day per postal code
Result: 95% reduction in API calls! 🎉
```

**Benefits:**
- ✅ Faster app startup (no API wait)
- ✅ Reduced server load
- ✅ Better offline support
- ✅ Consistent regional data throughout the day
- ✅ Cross-platform persistence (Web, iOS, Android)

---

## 🔍 Fuzzy Timestamp Matching (Data Merge Enhancement)

### Problem
- Energy Charts and regional renewable forecasts have slightly different timestamps
- Direct timestamp comparison fails for ~60 second variations
- Causes missed merges or duplicate entries

### Solution: ±60 Second Tolerance Window

```typescript
// Fuzzy timestamp matching algorithm
const TIMESTAMP_TOLERANCE_MS = 60 * 1000;  // ±60 seconds

function isTimestampMatch(ts1: number, ts2: number): boolean {
  return Math.abs(ts1 - ts2) <= TIMESTAMP_TOLERANCE_MS;
}
```

**When Used:**
- Merging Energy Charts prices with renewable forecasts
- Checking if data points already exist
- Preventing duplicate entries from API variations

**Example:**
```
Energy Charts timestamp:  1704067200000 (exact)
Renewable forecast:       1704067218000 (+18 seconds)

Is match? |1704067200000 - 1704067218000| = 18000ms <= 60000ms ✓ YES
```

---

**Last Updated**: January 4, 2026
**Strategy Version**: 3.1 + Regional Cache v1.3.0
**Status**: ✅ Active in production

## 📝 Version History

### v3.2 + Regional Cache v1.0 (January 4, 2026)
- **Regional Data Caching**: New persistent storage strategy for regional renewable data
- **Dual-Layer Caching**: Memory (15 min TTL) + Persistent (daily TTL)
- **Fuzzy Timestamp Matching**: ±60 second tolerance for timestamp comparisons
- **95% API Call Reduction**: From ~96/day to 1-2/day per postal code
- **Cross-Platform Support**: localStorage (Web) + AsyncStorage (iOS/Android)
- **Automatic Invalidation**: After midnight (local time)
- **Fire-and-Forget Storage**: Non-blocking persistent storage writes
- **Benefits**: Faster app startup, reduced server load, better offline support, consistent regional data
- **Status**: Merged to main, deployed to production v1.3.0

### v3.1 (November 19, 2025)
- **48h Renewable Forecast**: Discovered Energy Charts provides 48h renewable forecast (vs 24h prices)
- **Smart Enrichment**: Preserve ALL renewable timestamps (not just price timestamps)
- **aWATTar Price Enrichment**: Fill missing prices with aWATTar data (keep renewable forecast!)
- **Result**: Tomorrow now has BOTH price AND renewable data (no more grey bars!)
- **Key Innovation**: Energy Charts renewable (48h) + aWATTar prices (48h) = Complete coverage
- **Benefit**: Users see full renewable share forecast for tomorrow, not just prices
- **Technical**: Modified workflow merge to use union of price+renewable timestamps
- **Status**: No need for ENTSO-E - we already have all data from existing sources!

### v3.0 (November 17, 2025)
- **Simplified strategy**: Removed complex renewable enrichment
- **2x daily updates**: 12:00 + 15:00 UTC (when Day-Ahead prices available)
- **No renewable_map.json**: aWATTar data stays as-is (renewable_share = null)
- **Simple compare logic**: Only checks if max timestamp changed
- **Grey fading bars**: Frontend shows missing renewable data clearly
- **Rationale**: Previous enrichment was unreliable (EC API inconsistent)
- **Result**: Stable, predictable, transparent data pipeline
- **Limitation**: Tomorrow's data had grey bars (renewable_share = null)
- **SUPERSEDED**: v3.1 solves the grey bar problem by utilizing 48h renewable forecast

### v2.2 (November 16, 2025)
- **Renewable enrichment**: aWATTar data is enriched with EC renewable forecasts
- **24/7 updates**: Changed from 11:00-20:00 UTC to hourly around the clock
- **Improved compare logic**: Detects renewable data changes, not just timestamp changes
- **Key insight**: EC renewable forecast extends 48h (vs 24h for prices)
- **Result**: Tomorrow's aWATTar prices now include renewable share data!
- **Technical**: Saves `renewable_map.json` temporarily for cross-source enrichment
- **DEPRECATED**: Removed in v3.0 due to unreliable EC renewable forecast availability

### v2.1 (November 15, 2025)
- **Re-enabled aWATTar interpolation** with proper marking
- **Interpolation markers**: First 15-min = real data, rest = interpolated
- **Visual distinction**: Interpolated values displayed with dimmed opacity (0.4)
- **Auto-replacement**: New Energy Charts data overwrites aWATTar+interpolated data
- **Extended retention**: Data kept for 7 days instead of 48 hours
- **Benefit**: Smooth charts with clear indication of interpolated vs real data

### v2.0 (November 15, 2025)
- **Removed aWATTar interpolation**: No longer interpolates hourly data to 15-minute intervals
- **Data integrity**: aWATTar data keeps original 1-hour resolution
- **Mixed resolution**: Charts now display EC (15-min) + AW (60-min) at native intervals
- **Benefit**: No artificial data, only real measurements

### v1.0 (October 12, 2025)
- Initial hybrid data strategy
- aWATTar data was interpolated to 15-minute intervals
