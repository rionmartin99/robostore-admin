# RoboStore Admin

Standalone installable Admin Dashboard PWA for managing **RoboStore** orders, verifying payment screenshots, updating fulfillment status, and exporting CSV records.

- **Admin PWA:** https://rionmartin99.github.io/robostore-admin/

## First-Time Setup

1. Open the Admin PWA URL above.
2. Create your admin passcode (minimum 6 characters). It is stored as a salted iterated SHA-256 hash in Apps Script `ScriptProperties` — never in this repository.
3. You can also change or reset the passcode anytime from the linked Google Sheet via **Store Setup → Set / Change Admin PIN** or **Store Setup → Reset Admin PIN (Clear)**.
