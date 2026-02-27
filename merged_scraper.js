const fs = require('fs');

const API_BASE = "https://gamma-api.polymarket.com/events";
const SPORTS_REGEX = /\bnba\b/i;
const EXCLUDE_REGEX = /esports?|valorant|cs:?go|dota|lol|league of legends|honor of kings|call of duty/i;
const FUTURES_REGEX = /win the|champion|draft|mvp|award|qualify/i;
const DAILY_MATCH_REGEX = /\bvs\.?\b|\bo\/u\b/i;

const MIN_LIQUIDITY = 500;
const MIN_VOLUME = 100;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchOrderbook(tokenId) {
    await sleep(300); 
    const res = await fetch(`https://clob.polymarket.com/book?token_id=${tokenId}`);
    if (!res.ok) throw new Error(`Book API error: ${res.status}`);
    return res.json();
}

function processBook(bookData) {
    let b = 0;
    for (const bid of (bookData.bids || [])) {
        b += parseFloat(bid.price) * parseFloat(bid.size);
    }
    let a = 0;
    for (const ask of (bookData.asks || [])) {
        a += parseFloat(ask.price) * parseFloat(ask.size);
    }
    return {
        b: Math.round(b),
        a: Math.round(a)
    };
}

async function fetchSportsMarkets() {
    try {
        let allMarkets = [];
        let hasMore = true;
        let offset = 0;
        const limit = 100;

        // Phase 1: Fetch from Gamma API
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
                throw new Error(`Gamma API status: ${response.status}`);
            }

            const events = await response.json();
            if (!Array.isArray(events) || events.length === 0) {
                hasMore = false;
                break;
            }

            for (const event of events) {
                if (event.active !== true || event.closed === true) continue;

                const tags = event.tags || [];
                const hasSportTag = tags.some(t => t && t.label && SPORTS_REGEX.test(t.label));
                const hasExcludeTag = tags.some(t => t && t.label && EXCLUDE_REGEX.test(t.label));

                const eventTitle = event.title || "";
                if (EXCLUDE_REGEX.test(eventTitle) || FUTURES_REGEX.test(eventTitle)) continue;

                if (hasSportTag && !hasExcludeTag && Array.isArray(event.markets)) {
                    for (const market of event.markets) {
                        if (market.active !== true || market.closed === true) continue;

                        const marketTitle = market.question || market.title || "Unknown";
                        if (FUTURES_REGEX.test(marketTitle) || !DAILY_MATCH_REGEX.test(marketTitle)) continue;

                        const liquidity = parseFloat(market.liquidityNum || market.liquidity) || 0;
                        const volume = parseFloat(market.volumeNum || market.volume) || 0;

                        if (liquidity < MIN_LIQUIDITY || volume < MIN_VOLUME) continue;

                        let prices = [];
                        if (market.outcomePrices) {
                            try {
                                prices = typeof market.outcomePrices === 'string'
                                    ? JSON.parse(market.outcomePrices)
                                    : market.outcomePrices;
                            } catch (e) { }
                        }

                        let marketId = market.conditionId;
                        if (!marketId && market.clobTokenIds) {
                            marketId = Array.isArray(market.clobTokenIds) ? market.clobTokenIds.join(',') : market.clobTokenIds;
                        }

                        if (marketId && marketId !== "Unknown") {
                            allMarkets.push({
                                match: marketTitle,
                                v: Math.round(volume),
                                p: prices.map(p => parseFloat(p) || 0),
                                conditionId: marketId
                            });
                        }
                    }
                }
            }
            offset += limit;
            if (offset >= 10000) break;
        }

        // Sort by volume descending
        allMarkets.sort((a, b) => b.v - a.v);

        console.error(`Found ${allMarkets.length} markets. Fetching orderbooks...`);

        // Limit the number of markets if desired, but user didn't specify, so keeping all
        let finalData = [];

        // Phase 2: Fetch orderbooks for each market
        let count = 0;
        for (const m of allMarkets) {
            count++;
            process.stderr.write(`\rProcessing ${count}/${allMarkets.length}... `);
            let ob = null;
            try {
                // Rate limit protection before Markets API
                await sleep(300);
                const marketRes = await fetch(`https://clob.polymarket.com/markets/${m.conditionId}`);
                if (marketRes.ok) {
                    const marketData = await marketRes.json();
                    if (marketData.tokens && marketData.tokens.length >= 2) {
                        const yesToken = marketData.tokens[0].token_id;
                        const noToken = marketData.tokens[1].token_id;

                        // Sequential fetch with sleep(300) inside fetchOrderbook 
                        // to prevent PolyMarket IP bans 
                        const yesBook = await fetchOrderbook(yesToken);
                        const noBook = await fetchOrderbook(noToken);

                        ob = {
                            y: processBook(yesBook),
                            n: processBook(noBook)
                        };
                    }
                }
            } catch (err) {
                // Ignore error, ob will remain null to fail gracefully
            }

            finalData.push({
                match: m.match,
                v: m.v,
                p: m.p,
                ob: ob
            });
        }

        const minifiedJson = JSON.stringify(finalData);
        // Print to console as a single, unformatted line
        console.log(minifiedJson);
        // Write the complete combined JSON array to a file
        fs.writeFileSync('./polytrader_merged.json', minifiedJson);

    } catch (error) {
        console.error(JSON.stringify([]));
        process.exit(1);
    }
}

fetchSportsMarkets();
