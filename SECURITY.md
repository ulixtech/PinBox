# Security policy

## Reporting a vulnerability

Please do not publish exploit details or sensitive user data in a public issue. The repository does not currently specify a private security contact. Before a public release, its maintainers should add a monitored private reporting channel and response expectations here.

## User data and secrets

- Keep provider API keys in local extension storage; never include real keys in source, screenshots, issues, logs, or pull requests.
- Treat exported bookmark libraries as sensitive: they can contain private URLs and titles.
- AI sharing is opt-in and disabled by default. When enabled, bookmark title, URL, and an optional page description may be sent to the selected provider unless the domain is excluded. Review that provider's data handling terms.
- Domain exclusions are user-managed defense in depth, not a substitute for checking what data is sent.

## Release review

Before publishing a release, inspect permissions and host access, review all outbound requests and bundled assets, test with a clean profile, and provide a private vulnerability-reporting contact.
