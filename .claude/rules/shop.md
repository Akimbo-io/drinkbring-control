---
paths:
  - "src/lib/cloudcart.ts"
  - "src/lib/promo-prices.ts"
  - "src/app/api/cloudcart/**"
  - "src/app/api/catalog/**"
---

# Shop (CloudCart) traps

- **Creating a product** from the review screen (`/api/catalog/approve-product`, action `create`) makes a
  product that is on sale at once (`draft: "no"`). The `describe` action touches no store.
- **Код/SKU lives on the CloudCart variant** (`variant.sku`), not on `products.sku` in our mirror, which is unreliable.
- **Photos before the variant**: the shop locks the main photo when the first variant is created or a draft is
  published, so `approve-product` attaches photos first. A `draft` yes→no flip repairs an existing product.
- **No tags in API v2**: the storefront search (`?query=`) matches words in the descriptions instead.
- **Promo prices** are not on products or variants: they come from `GET /product-to-discount` (cents, `active`,
  dates, `customer_group_id`), read by `listProductDiscounts()`. A percentage on a whole category is not in it.
- **Every write** goes through `shopWrite()` in `src/lib/cloudcart.ts`, which refuses in test mode (`TestModeError`), so
  scripts refuse too. A screen still asks `isLiveMode()` first, to show a simulation instead of an error (a check enforces both).
