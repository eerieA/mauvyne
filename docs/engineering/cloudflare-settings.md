# Cloudflare settings

Settings for the website that are in the Cloudflare dashboard and not in this repo. All three features can change the pages Cloudflare serves, and are off so that the site is exactly what was built.

Menu paths as of December 2026. If one has moved, search the dashboard for the feature's name.

| Feature | Where | Set to |
|---|---|---|
| Email Address Obfuscation | The domain's page > **Security** > **Settings**, under **Client-side abuse** | Off. Cloudflare turns it on when you sign up |
| Rocket Loader | The domain's page > **Speed** > **Settings** > **Content Optimization** | Off |
| Web Analytics, also called Real User Measurements (RUM) | The account's main page > **Observability** > **Analytics** > **Web analytics** > `...` next to the domain > **Manage site** > **General** | Disable |

These settings apply to the whole domain. If another site on it needs one of them, turn it off for only Mauvyne's address with a Configuration Rule.

To check the result, do the first step of [section 27 of the manual tests](../manual-tests.md#27-the-published-website).

The address itself isn't set in the dashboard: `npm run deploy` sets it from `wrangler.jsonc` ([Publishing the website](architecture.md#publishing-the-website)).
