# PaidTwice

A web app that finds duplicate supplier payments in a CSV. The check is free; the full report is a one-time $149 for a 30-day pass.

The ledger is processed in the visitor's browser. The server only serves pages, opens Stripe Checkout and checks with Stripe that a pass was paid for. There is no database and there are no npm dependencies.

## Go live

1. Create a [Stripe](https://dashboard.stripe.com/register) account and finish its identity and bank checks.
2. In [Render](https://dashboard.render.com/blueprints), create a Blueprint from this repository and select this branch. It reads `render.yaml` and asks for three values:
   - `STRIPE_SECRET_KEY`: start with the test key (`sk_test_...`)
   - `SELLER_NAME`: the person or business selling, shown to buyers
   - `SUPPORT_EMAIL`: shown publicly
3. Buy a pass with Stripe's test card, 4242 4242 4242 4242. Then switch to the live key.

Checkout stays off until all three values are set.

Optional settings: `PRICE_CENTS` (default 14900), `BASE_URL` (set this when you add your own domain) and `STRIPE_TAX=true` (after you set up Stripe Tax).

Render's free plan sleeps when idle, so the first visit can be slow. Move to a paid plan before sending traffic.

## What $2,000 a week takes

Stripe's standard US rate of 2.9% + $0.30 leaves $144.38 per sale, before tax and hosting. That is **14 sales a week**.

| Free checks that end in a sale | Free checks needed a week |
| --- | --- |
| 1% | 1,400 |
| 3% | 467 |
| 5% | 280 |

These rates are examples, not forecasts. Nothing has been sold yet.

## Running costs in attention

- Refunds and disputes are handled in Stripe. A full refund ends the pass automatically.
- Support email and tax filing are yours.
- Have the terms and privacy pages checked for where you sell.

## Known limits

- The report is locked in the browser, so a technical visitor could bypass the paywall. Locking it on a server would mean uploading ledgers.
- The rules were tested on made-up ledgers, not real customer files.
- Amounts are treated as one currency and shown with a $ sign.

## Develop

    npm start
    npm test

Needs Node 20 or later. Detection rules are in `public/engine.js`. The Archivo font is under the SIL Open Font License (`public/archivo-LICENSE.txt`).
