#!/bin/bash
IFS=$'\t\n'
set -euo pipefail
cat <<EOF
# Sample carajillo configuration.
# See README.md for more details.

# Company information for email templates
COMPANY_NAME=Company Name # optional
COMPANY_ADDRESS=Company Address # optional
COMPANY_LOGO=https://example.com/logo.png # optional

# Domains where submission forms may be created
# Set CORS_ORIGIN to space separated list of origins or '*' to allow all origins.
CORS_ORIGIN=https://example.com https://other.example.com # default: none (cross site requests are blocked)

# Number of proxies to trust
# @see https://github.com/express-rate-limit/express-rate-limit/wiki/Troubleshooting-Proxy-Issues
# @see https://expressjs.com/en/guide/behind-proxies.html
NUMBER_OF_PROXIES=1 # default: 1

# Secret key for JWT token signing
JWT_SECRET=$(dd count=1 ibs=32 if=/dev/random status=none | base64) # required
# How long token in email confirmation link is valid
# After this time another confirmation email will be sent when needed
# See: https://github.com/vercel/ms#readme for time delta syntax
JWT_EXPIRATION=1 year # default: 1 year

# Loops.so API key
# https://app.loops.so/settings?page=api
LOOPS_SO_SECRET=your-secret-key-here # required
# Contact property with the double opt-in status
LOOPS_OPT_IN_PROPERTY=xOptInStatus # default: xOptInStatus
# Space separated IDs of mailing lists managed by Carajillo
# default: all public lists
# LOOPS_MAILING_LISTS=list-id-1 list-id-2
# Space separated names of contact properties that a form may set, besides language and referer
# default: any property, also userId and userGroup
# LOOPS_ALLOWED_PROPERTIES=firstName lastName

# CAPTCHA provider (recaptcha|none)
CAPTCHA_PROVIDER=recaptcha # default: 'recaptcha'
# CAPTCHA threshold in range 0.0 (more lenient) to 1.0 (more restrictive)
CAPTCHA_THRESHOLD=0.5 # default: 0.5

# CAPTCHA branding (none|badge|disclaimer)
CAPTCHA_BRANDING=disclaimer # default: 'disclaimer'

# reCAPTCHA site key, secret key
# https://console.cloud.google.com/security/recaptcha/
RECAPTCHA_SITE_KEY=your-site-key # required for recaptcha
RECAPTCHA_SECRET=your-secret-key-here # required for recaptcha
EOF
