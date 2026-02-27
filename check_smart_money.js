const args = process.argv.slice(2);
const conditionId = args[0];

if (!conditionId) {
    console.error(JSON.stringify({ error: "No conditionId provided" }));
    process.exit(1);
}

const MARKETS_URL = `https://clob.polymarket.com/markets/${conditionId}`;

async function fetchOrderbook(tokenId) {
    const res = await fetch(`https://clob.polymarket.com/book?token_id=${tokenId}`);
    if (!res.ok) throw new Error(`Book API error: ${res.status}`);
    return res.json();
}

function processBook(bookData) {
    let totalBidsUsd = 0;
    let highestBidPrice = 0;
    
    for (const bid of (bookData.bids || [])) {
        const price = parseFloat(bid.price);
        const size = parseFloat(bid.size);
        totalBidsUsd += price * size;
        if (price > highestBidPrice) highestBidPrice = price;
    }

    let totalAsksUsd = 0;
    for (const ask of (bookData.asks || [])) {
        const price = parseFloat(ask.price);
        const size = parseFloat(ask.size);
        totalAsksUsd += price * size;
    }

    return {
        total_bids_usd: Number(totalBidsUsd.toFixed(2)),
        total_asks_usd: Number(totalAsksUsd.toFixed(2)),
        highest_bid_price: Number(highestBidPrice.toFixed(4))
    };
}

async function main() {
    try {
        const marketRes = await fetch(MARKETS_URL);
        if (!marketRes.ok) {
            throw new Error(`Markets API error: ${marketRes.status}`);
        }
        const marketData = await marketRes.json();
        
        if (!marketData.tokens || marketData.tokens.length < 2) {
            throw new Error("Tokens not found or less than 2 outcomes");
        }

        const yesToken = marketData.tokens[0].token_id;
        const noToken = marketData.tokens[1].token_id;

        const [yesBook, noBook] = await Promise.all([
            fetchOrderbook(yesToken),
            fetchOrderbook(noToken)
        ]);

        const yesSide = processBook(yesBook);
        const noSide = processBook(noBook);

        const result = {
            market_id: conditionId,
            yes_side: yesSide,
            no_side: noSide
        };

        console.log(JSON.stringify(result));
    } catch(err) {
        console.error(JSON.stringify({ error: err.message }));
        process.exit(1);
    }
}
main();
