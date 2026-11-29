# Supply these variables to the private DSH Host that serves the authentication gateway.
# The origin is the browser-facing address. Off loopback it must use HTTPS.
# $env:DSH_AUTH_PUBLIC_ORIGIN = 'http://127.0.0.1:3080'
# $env:DSH_AUTH_BACKEND = 'postgres'
# $env:DSH_AUTH_REGISTRATION_ENABLED = 'true'
# Passwords allow 6 to 128 characters by default. Set a higher minimum if needed.
# $env:DSH_AUTH_MIN_PASSWORD_LENGTH = '6'

# Set both only when initializing the first administrator of an empty database.
# $env:DSH_AUTH_BOOTSTRAP_USERNAME = 'your-admin-name'
# $env:DSH_AUTH_BOOTSTRAP_PASSWORD = 'YOUR_INITIAL_ADMIN_PASSWORD'
