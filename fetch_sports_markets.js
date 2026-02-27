const fs = require('fs');

const API_BASE = "https://gamma-api.polymarket.com/events";

// 1. Target NBA Only
const SPORTS_REGEX = /\bnba\b/i;

// 2. Exclude Futures/Outrights & Esports
const EXCLUDE_REGEX = /esports?|valorant|cs:?go|dota|lol|league of legends|honor of kings|call of duty/i;
const FUTURES_REGEX = /win the|champion|draft|mvp|award|qualify/i;

// 3. Require Daily Match Format (" vs. ", " vs ", " O/U ")
const DAILY_MATCH_REGEX = /\bvs\.?\b|\bo\/u\b/i;

// Threshold untuk filter market "mati"
const MIN_LIQUIDITY = 500;
const MIN_VOLUME = 100;

// Helper to convert UTC date to New York local time (YYYY-MM-DD HH:mm)
function formatToNYTime(utcString) {
    if (!utcString || utcString === "Unknown") return "Unknown";
    try {
        const date = new Date(utcString);
        if (isNaN(date.getTime())) return "Unknown";

        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/New_York',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });

        const parts = formatter.formatToParts(date);
        const p = {};
        for (const part of parts) {
            p[part.type] = part.value;
        }

        const hour = p.hour === '24' ? '00' : p.hour;

        return `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}`;
    } catch (e) {
        return "Unknown";
    }
}

async function fetchSportsMarkets() {
    try {
        let allMarkets = [];
        let hasMore = true;
        let offset = 0;
        const limit = 100;

        while (hasMore) {
            const url = `${API_BASE}?active=true&closed=false&limit=${limit}&offset=${offset}`;

            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);

            let response;
            try {
                response = await fetch(url, { signal: controller.signal });
            } catch (err) {
                clearTimeout(timeoutId);
                throw err;
            }

            clearTimeout(timeoutId);

            if (!response.ok) {
                throw new Error(`Gamma API responded with status: ${response.status}`);
            }

            const events = await response.json();

            if (!Array.isArray(events) || events.length === 0) {
                hasMore = false;
                break;
            }

            for (const event of events) {
                if (event.active !== true || event.closed === true) continue;

                const tags = event.tags || [];
                // Cek apakah punya tag olahraga DAN BUKAN esports
                const hasSportTag = tags.some(t => t && t.label && SPORTS_REGEX.test(t.label));
                const hasExcludeTag = tags.some(t => t && t.label && EXCLUDE_REGEX.test(t.label));

                // Judul event juga divalidasi supaya aman
                const eventTitle = event.title || "";
                const isEsportTitle = EXCLUDE_REGEX.test(eventTitle);
                const isFutureEvent = FUTURES_REGEX.test(eventTitle);

                if (hasSportTag && !hasExcludeTag && !isEsportTitle && !isFutureEvent && Array.isArray(event.markets)) {
                    for (const market of event.markets) {
                        if (market.active !== true || market.closed === true) continue;

                        const marketTitle = market.question || market.title || "Unknown";

                        // Reject futures and require daily match format
                        if (FUTURES_REGEX.test(marketTitle)) continue;
                        if (!DAILY_MATCH_REGEX.test(marketTitle)) continue;

                        const liquidity = parseFloat(market.liquidityNum || market.liquidity) || 0;
                        const volume = parseFloat(market.volumeNum || market.volume) || 0;

                        // 3. FILTERING: Buang market yang sepi atau tidak likuid
                        if (liquidity < MIN_LIQUIDITY || volume < MIN_VOLUME) continue;

                        let prices = [];
                        if (market.outcomePrices) {
                            try {
                                prices = typeof market.outcomePrices === 'string'
                                    ? JSON.parse(market.outcomePrices)
                                    : market.outcomePrices;
                            } catch (e) { }
                        }

                        // Ambil waktu dari event atau market (biasanya dalam format ISO 8601)
                        const rawDate = market.endDate || event.startDate || event.endDate || "Unknown";

                        // Extract unique market identifier for CLOB API
                        let marketId = market.conditionId;
                        if (!marketId && market.clobTokenIds) {
                            marketId = Array.isArray(market.clobTokenIds) ? market.clobTokenIds.join(',') : market.clobTokenIds;
                        }

                        allMarkets.push({
                            title: marketTitle,
                            date: formatToNYTime(rawDate),
                            market_id: marketId || "Unknown",
                            liquidity: Math.round(liquidity),
                            volume: Math.round(volume),
                            prices: prices.map(p => parseFloat(p) || 0)
                        });
                    }
                }
            }

            offset += limit;
            if (offset >= 10000) break;
        }

        // 4. SORTING: Urutkan dari volume terbesar ke terkecil agar agen baca yang paling relevan duluan
        allMarkets.sort((a, b) => b.volume - a.volume);

        const minifiedJson = JSON.stringify(allMarkets);
        console.log(minifiedJson);
        fs.writeFileSync('./polytrader_sports.json', minifiedJson);

    } catch (error) {
        if (error.name === 'AbortError') {
            console.error(JSON.stringify([]));
            console.error("Error: Gamma API fetch timed out.");
        } else {
            console.error(JSON.stringify([]));
            console.error("Error fetching sports markets:", error.message);
        }
        process.exit(1);
    }
}

fetchSportsMarkets();