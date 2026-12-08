# Synthetic fixtures (not real prices)

Every product, price and barcode in this folder is made up to exercise the parsers. They follow
the public shape of each platform's data (Shopify `products.json`, WooCommerce Store API, the
PriceSmart merchant feed) but were not collected from any retailer. Never ingest them anywhere
except a local mock endpoint; the runner refuses a non-localhost ingest URL with `--fixtures`.
