# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]
- subscriptions are managed through mailing lists, so a Loops account can be shared with other tools (#78);
  see "Upgrading" in the README for a one-time cleanup of contacts
- mailing lists are joined only after confirmation, also by existing contacts
- unsubscribing leaves the managed lists and does not change `subscribed`
- people who unsubscribed before can sign up again
- new settings: `LOOPS_MAILING_LISTS` and `LOOPS_OPT_IN_PROPERTY`
- new setting `LOOPS_ALLOWED_PROPERTIES` limits the contact properties that a form can set
- forms can request only managed lists; a form that uses a private list needs `LOOPS_MAILING_LISTS`
- fix: people who typed capital letters in their email address can confirm their subscription
- fix: links expire after one year by default instead of 1000 years
- tokens, links that contain them and CAPTCHA tokens are logged only in development
- fix: rate limits on Netlify count each client IP separately
- fix: invalid requests get a 4xx status instead of 500
- security: `referer` has to be an http(s) page on `CORS_ORIGIN` or the own origin; other sign-ups get status 400
- fix: API responses, also errors, have `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`
- fix: `netlify-import-env.bash` marks `HCAPTCHA_SECRET` as secret and works when a CAPTCHA secret is missing
- fix: hCaptcha Enterprise scores are read as risk, so bots are refused instead of people;
  a higher `CAPTCHA_THRESHOLD` is stricter with every provider

## [v1.1.1] - 2026-02-25
- publish using node 22

## [v1.1] - 2026-02-25
- hCAPTCHA support
- different captcha branding options
- auth token refresh procedure

## [v1.0.2] - 2026-01-04
- publishing fix atempt
- remove auto release github workflow

## [v1.0.1] - 2026-01-04
- fix - allow cross origin form action (or no action)
- frontend refactor

## [v1.0.0] - 2026-01-03

### Initial release
- Double opt-in subscription flow
- Panel for users to manage mailing list subscription
- Localization support
- reCAPTCHA v3 validation
- CORS enabled
- Deployable as netlify functions
- Comprehensive test suite
- API documentation with OpenAPI specification

[v1.0.0]: https://github.com/cozy-blogs/carajillo/releases/tag/v1.0.0
[v1.0.1]: https://github.com/cozy-blogs/carajillo/releases/tag/v1.0.1
[v1.0.2]: https://github.com/cozy-blogs/carajillo/releases/tag/v1.0.2
[v1.1]: https://github.com/cozy-blogs/carajillo/releases/tag/v1.1
[Unreleased]: https://github.com/cozy-blogs/carajillo/compare/v1.1...HEAD

