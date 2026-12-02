# Supply these variables to the private DSH Host that serves the authentication gateway.
# Optional for a trusted HTTPS gateway. Use a 32–256 character URL-safe secret.
# $env:DSH_AUTH_PROXY_SECRET = 'YOUR_GATEWAY_SHARED_SECRET'
# $env:DSH_AUTH_BACKEND = 'postgres'
# $env:DSH_AUTH_REGISTRATION_ENABLED = 'true'
# Passwords allow 6 to 128 characters by default. Set a higher minimum if needed.
# $env:DSH_AUTH_MIN_PASSWORD_LENGTH = '6'

# Set both only when initializing the first administrator of an empty database.
# $env:DSH_AUTH_BOOTSTRAP_USERNAME = 'your-admin-name'
# $env:DSH_AUTH_BOOTSTRAP_PASSWORD = 'YOUR_INITIAL_ADMIN_PASSWORD'
