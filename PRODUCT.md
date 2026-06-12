# Product

## Register

product

## Users

- **Frina** — owner of drinkbring.com, non-technical. Reads requirements as intent, not spec. Wants business outcomes: more sales, correct prices, less manual work. Uses the panel occasionally to check state and approve things.
- **Plamen** — handles day-to-day operations including customer mail. Works in the panel daily.
- **Shop workers** — staff doing catalog upkeep, price checks, content publishing. Bulgarian speakers, comfortable with web shops but not with developer tooling.
- **Anchor Media operators** (Valentin, Nikola) — technical operators who maintain agents and occasionally run jobs on behalf of the client.

Context: daily operations of a premium Bulgarian online alcohol retailer (~3,059 products) on the CloudCart platform. The UI is Bulgarian-language.

## Product Purpose

Internal ops dashboard ("control panel") for drinkbring.com. It automates and supervises:

1. Catalog sync + AI enrichment of product descriptions (CloudCart v2 API)
2. Competitor price monitoring (scrapers + matcher) and suggest-then-approve price corrections
3. AI content generation: social posts, SEO blog articles, 9:16 product videos
4. Customer mail triage, daily news digest, feed export

Success = a non-technical team can run pricing and content operations safely. Nothing destructive ever reaches the live shop without explicit human approval (CLOUDCART_PUSH_ENABLED master switch, per-product confirmation, preview-proof before PATCH).

## Brand Personality

"Хартия" (Paper) direction, chosen by the client from claude.design exploration: warm paper background + ink-red accent, Lora serif headings, OKLCH color. Calm, premium, trustworthy — like a well-set wine catalog, not a tech tool. Bulgarian-first voice, plain words over jargon.

## Anti-references

- Generic shadcn/admin-template look (default dark sidebar, identical stat cards)
- Dark "crypto terminal" dashboards
- English tech jargon leaking into the Bulgarian UI
- AI-slop tells: gradient text, glassmorphism, hero-metric rows

## Design Principles

1. **Safety visible** — every action that can touch the live shop must look different, preview first, and require explicit confirmation. The user should always know whether something is a draft, a suggestion, or live.
2. **Honesty over polish** — never present mock or stale data as real. Show data freshness and source.
3. **Recognition over recall** — non-technical users must understand every screen without training. Plain Bulgarian labels, no internal codenames.
4. **One job per screen** — each screen answers one operational question and offers its primary action prominently.
5. **Approve, don't operate** — the AI agents do the work; the human's job is to review and approve. Optimize flows for fast review.

## Accessibility & Inclusion

- WCAG AA contrast; readable serif at body sizes
- Bulgarian language throughout; no untranslated technical strings
- Touch-friendly targets (owner may check from a phone/tablet)
