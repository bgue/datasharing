# SoftOpen

A subscription list of restaurants and bars that have just filed for a license, for people who sell to them. $49 a month.

The server reads three official open-data feeds every three hours (Texas, New York State, Chicago). Filings 21 days old or more appear on free city pages that search engines can index. Newer ones are for subscribers, as a filterable list, a CSV and a private feed link. Stripe holds the subscriber records, so there is no database. There are no npm dependencies.

## Go live

1. In [Stripe](https://dashboard.stripe.com), finish the identity and bank checks. Then save the customer portal settings with cancellation turned on, under Settings > Billing > Customer portal. The "Manage or cancel" button needs this.
2. In [Render](https://dashboard.render.com/blueprints), create a Blueprint from this repository and branch. It reads `render.yaml` and asks for `STRIPE_SECRET_KEY` (use the test key first), `SELLER_NAME` and `SUPPORT_EMAIL`. The name and email are shown publicly.
3. Subscribe with test card 4242 4242 4242 4242, open the list, then cancel. Switch to the live key.

Checkout stays off until all three values are set. Optional: `PRICE_CENTS`, `BASE_URL` (for your own domain), `STRIPE_TAX=true`.

Render's free plan sleeps when idle and refetches the data on waking. Use a paid plan before sending people to it.

## What $2,000 a week takes

$2,000 a week is $8,667 a month. A $49 subscription leaves about $46.94 after Stripe's standard US card fee (2.9% + $0.30) and its Billing fee (0.7%), so it takes about **185 active subscribers**, before tax and hosting. There are none yet.

## Known limits

- No phone numbers or emails in the source data. New York gives only the company name.
- A filing can be a change of owner or an added license, not a new venue.
- Competitors sell similar lists, some for less and with more states.
- No email alerts. Subscribers visit the page or connect the feed.
- If an agency changes its format, that source stops updating and an error is logged. Check `/health`.
- Confirm each agency's data terms, and have the terms and privacy pages reviewed, before charging.

## Develop

    npm start
    npm test

Needs Node 20 or later. Add a source in `data.js`. The Archivo font is under the SIL Open Font License (`public/archivo-LICENSE.txt`).
