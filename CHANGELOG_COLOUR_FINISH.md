# Colour ↔ Finish ↔ Pricing (live reflection)

## Backend
- `pricing.finish_options_for_product(project, product, package)` returns every finish for a product with:
  - state / effective_state (included | upgrade | unavailable)
  - unit_price / price_inc_gst (model upgrade for that finish)
  - colour_lump_sum (group one-time charge)
  - variant_id, swatch, image_url
- `GET /api/client/catalog-products/` now includes `finish_options` on each product (plus existing resolved price for the confirmed/default colour).

## Frontend
- **ProductCard** — finish swatches drive live inclusion badge, upgrade price, colour lump-sum line, and gallery image.
- **SelectionPicker** — colour chips show per-finish price; unavailable finishes are disabled; cart lines store `variant_id` + `colour_finish_id` and the finish-specific unit price.
- **PhaseMarketplace** — maps `finish_options` into ProductCard; colour change updates inclusion/price on the card.

## How it works for the client
1. Colour Studio confirms a group finish (lump sum once per group).
2. Product selection shows only package-available finishes.
3. Clicking a finish updates that product’s price + image immediately.
4. Cart stores the chosen colour + variant so invoices and PDFs stay accurate.
